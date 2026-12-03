import { encode } from 'blurhash';
import sharp from 'sharp';
import { BRAND_COLOR } from 'src/shared/brand';

/**
 * The bottom colour is the dominant colour of this many SOURCE pixels at the
 * bottom of the image (not of a downscaled copy): clients render the card
 * footer/gradient from that exact strip.
 */
export const BOTTOM_STRIP_HEIGHT = 10;

/**
 * BlurHash default component grid when the request omits `blurhashComponents`.
 * 3×2 is deliberately smoother than the common 4×3: the placeholder should be
 * a soft blur, not a sharp preview. Clients that need more detail pass their
 * own components explicitly.
 */
export const DEFAULT_BLURHASH_COMPONENTS = { x: 3, y: 2 } as const;

/** Whole-image colour analysis samples at most this many pixels per side. */
const ANALYSIS_MAX_SIDE = 64;

/** BlurHash is encoded from a small sample — it is a blur by definition. */
const BLURHASH_SAMPLE_SIDE = 32;

/**
 * Colours are bucketed by their top 4 bits per channel (16 levels). The bucket
 * is wide enough to absorb lossy WebP/JPEG rounding (the brand survives
 * compression) while still separating visually distinct areas.
 */
const QUANTIZATION_SHIFT = 4;

export interface BlurhashComponents {
  x: number;
  y: number;
  /** `false` averages gamma-space colours; omitted means linear light. */
  linear?: boolean;
}

export interface CoverImageAnalysis {
  primaryColor: string;
  bottomColor: string;
  blurhash: string;
}

interface Rgb {
  r: number;
  g: number;
  b: number;
}

interface Bucket extends Rgb {
  count: number;
}

interface RawImage {
  data: Buffer;
  height: number;
  width: number;
}

const parseHex = (hex: string): Rgb => ({
  b: Number.parseInt(hex.slice(5, 7), 16),
  g: Number.parseInt(hex.slice(3, 5), 16),
  r: Number.parseInt(hex.slice(1, 3), 16),
});

const BRAND = parseHex(BRAND_COLOR);

const bucketKey = ({ b, g, r }: Rgb): number =>
  ((r >> QUANTIZATION_SHIFT) << 8) |
  ((g >> QUANTIZATION_SHIFT) << 4) |
  (b >> QUANTIZATION_SHIFT);

const BRAND_BUCKET = bucketKey(BRAND);

const channelToHex = (value: number): string =>
  Math.max(0, Math.min(255, Math.round(value)))
    .toString(16)
    .padStart(2, '0');

const toHex = ({ b, g, r }: Rgb): string =>
  `#${channelToHex(r)}${channelToHex(g)}${channelToHex(b)}`;

/** Decodes an image into RGBA bytes, optionally downscaled (aspect preserved). */
const decodeRgba = async (
  image: Buffer,
  maxSide?: number,
): Promise<RawImage> => {
  let pipeline = sharp(image).rotate();
  if (maxSide !== undefined) {
    pipeline = pipeline.resize({
      fit: 'inside',
      height: maxSide,
      width: maxSide,
      withoutEnlargement: false,
    });
  }
  const { data, info } = await pipeline
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, height: info.height, width: info.width };
};

/**
 * Dominant colour of a rectangular region, expressed as a hex string.
 *
 * This area-share rule is the canonical algorithm for every platform (it
 * replaces the per-platform engines): count pixels per quantized colour bucket
 * and pick the bucket with the most area. The brand rule is layered on top —
 * when the brand bucket covers MORE than half of the region the brand hex is
 * returned as-is; when it is present but covers at most half, the most
 * represented NON-brand colour wins, so a brand accent never tints a card whose
 * dominant colour is something else.
 */
export const dominantColor = (
  image: RawImage,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): string => {
  const startX = Math.max(0, Math.floor(x0));
  const startY = Math.max(0, Math.floor(y0));
  const endX = Math.min(image.width, Math.ceil(x1));
  const endY = Math.min(image.height, Math.ceil(y1));

  const buckets = new Map<number, Bucket>();
  let brandCount = 0;
  let total = 0;

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const offset = (y * image.width + x) * 4;
      const r = image.data[offset];
      const g = image.data[offset + 1];
      const b = image.data[offset + 2];
      const key = bucketKey({ b, g, r });

      const bucket = buckets.get(key);
      if (bucket) {
        bucket.count += 1;
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
      } else {
        buckets.set(key, { b, count: 1, g, r });
      }
      if (key === BRAND_BUCKET) {
        brandCount += 1;
      }
      total += 1;
    }
  }

  if (total === 0) {
    throw new Error('Cannot analyse colours of an empty image region');
  }

  const brandShare = brandCount / total;
  if (brandShare > 0.5) {
    return BRAND_COLOR;
  }

  const candidates =
    brandShare > 0
      ? [...buckets.entries()].filter(([key]) => key !== BRAND_BUCKET)
      : [...buckets.entries()];

  let dominant: [number, Bucket] | null = null;
  for (const entry of candidates) {
    if (dominant === null || entry[1].count > dominant[1].count) {
      dominant = entry;
    }
  }

  // Unreachable in practice: brandShare <= 0.5 guarantees at least one
  // non-brand pixel when brandShare > 0, and the unfiltered list is non-empty
  // otherwise. Defensive fallback keeps the brand contract intact.
  if (dominant === null) {
    return BRAND_COLOR;
  }

  const bucket = dominant[1];
  return toHex({
    b: bucket.b / bucket.count,
    g: bucket.g / bucket.count,
    r: bucket.r / bucket.count,
  });
};

/** sRGB transfer curve — the inverse of the encoder's internal linearisation. */
const linearToSrgbByte = (value: number): number => {
  const clamped = Math.max(0, Math.min(1, value));
  const encoded =
    clamped <= 0.0031308
      ? clamped * 12.92
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.trunc(encoded * 255 + 0.5);
};

/**
 * The npm encoder always linearises sRGB bytes before averaging. `linear: false`
 * means "average gamma-space colours": pre-encoding every byte through the same
 * transfer curve cancels that linearisation (up to byte rounding), so the
 * encoder averages the raw sRGB values instead of linear light.
 */
const gammaSpacePixels = (data: Buffer): Uint8ClampedArray => {
  const pixels = new Uint8ClampedArray(data.length);
  for (let offset = 0; offset < data.length; offset += 4) {
    pixels[offset] = linearToSrgbByte(data[offset] / 255);
    pixels[offset + 1] = linearToSrgbByte(data[offset + 1] / 255);
    pixels[offset + 2] = linearToSrgbByte(data[offset + 2] / 255);
    pixels[offset + 3] = data[offset + 3];
  }
  return pixels;
};

/**
 * Computes every server-authoritative cover value from one image:
 * `bottomColor` from the bottom 10 source rows, `primaryColor` from the whole
 * image, and `blurhash` from a small RGBA sample.
 *
 * Throws when the buffer is not a decodable image — the caller maps that to a
 * client error.
 */
export const analyzeCoverImage = async (
  image: Buffer,
  components: BlurhashComponents = DEFAULT_BLURHASH_COMPONENTS,
): Promise<CoverImageAnalysis> => {
  const native = await decodeRgba(image);
  const bottomColor = dominantColor(
    native,
    0,
    native.height - BOTTOM_STRIP_HEIGHT,
    native.width,
    native.height,
  );

  const wholeImage = await decodeRgba(image, ANALYSIS_MAX_SIDE);
  const primaryColor = dominantColor(
    wholeImage,
    0,
    0,
    wholeImage.width,
    wholeImage.height,
  );

  const blurSample = await decodeRgba(image, BLURHASH_SAMPLE_SIDE);
  const blurPixels =
    components.linear === false
      ? gammaSpacePixels(blurSample.data)
      : new Uint8ClampedArray(blurSample.data);
  const blurhash = encode(
    blurPixels,
    blurSample.width,
    blurSample.height,
    components.x,
    components.y,
  );

  return { blurhash, bottomColor, primaryColor };
};
