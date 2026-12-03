import { decode } from 'blurhash';
import sharp from 'sharp';
import { BRAND_COLOR } from 'src/shared/brand';
import {
  analyzeCoverImage,
  dominantColor,
  DEFAULT_BLURHASH_COMPONENTS,
} from './cover-analysis';

type Rgb = [red: number, green: number, blue: number];

const BLACK: Rgb = [0, 0, 0];
const BLUE: Rgb = [0, 0, 255];
const GREEN: Rgb = [0, 128, 0];
const RED: Rgb = [255, 0, 0];
const BRAND: Rgb = [241, 96, 49];

/** Builds a lossless PNG from a per-pixel colour function. */
const makePng = (
  width: number,
  height: number,
  colorAt: (x: number, y: number) => Rgb,
): Promise<Buffer> => {
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = colorAt(x, y);
      const offset = (y * width + x) * 3;
      data[offset] = r;
      data[offset + 1] = g;
      data[offset + 2] = b;
    }
  }
  return sharp(data, { raw: { channels: 3, height, width } })
    .png()
    .toBuffer();
};

const decodeToRgba = async (png: Buffer) => {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, height: info.height, width: info.width };
};

describe('cover colour analysis', () => {
  it('returns the brand colour when the brand fills more than half of the strip', async () => {
    // 30 rows black, then a bottom strip that is 60% brand / 40% red.
    const png = await makePng(40, 40, (x, y) => {
      if (y < 30) return BLACK;
      return x < 24 ? BRAND : RED;
    });

    const analysis = await analyzeCoverImage(png);

    expect(analysis.bottomColor).toBe(BRAND_COLOR);
    // The brand occupies only 15% of the whole image — black wins there.
    expect(analysis.primaryColor).toBe('#000000');
  });

  it('returns the most represented non-brand colour when the brand is present but at most half', async () => {
    // The bottom strip is exactly 50% brand / 50% blue: the brand rule does
    // not fire and the dominant NON-brand colour must win.
    const png = await makePng(40, 40, (x, y) => {
      if (y < 30) return BLACK;
      return x < 20 ? BRAND : BLUE;
    });

    const analysis = await analyzeCoverImage(png);

    expect(analysis.bottomColor).toBe('#0000ff');
    expect(analysis.primaryColor).toBe('#000000');
  });

  it('uses the dominant colour when the brand is absent', async () => {
    const png = await makePng(20, 20, () => GREEN);

    const analysis = await analyzeCoverImage(png);

    expect(analysis.bottomColor).toBe('#008000');
    expect(analysis.primaryColor).toBe('#008000');
  });

  it('analyses only the bottom source strip for bottomColor', async () => {
    // Top 90% green, bottom strip black: bottomColor must be black even though
    // green dominates the whole image.
    const png = await makePng(40, 40, (_x, y) => (y < 30 ? GREEN : BLACK));

    const analysis = await analyzeCoverImage(png);

    expect(analysis.bottomColor).toBe('#000000');
    expect(analysis.primaryColor).toBe('#008000');
  });
});

describe('blurhash encoding', () => {
  it('encodes a decodable hash from the image and uses 3x2 by default', async () => {
    const png = await makePng(16, 16, (x, y) =>
      x < 8 ? BRAND : y < 8 ? BLUE : GREEN,
    );

    const analysis = await analyzeCoverImage(png);

    expect(analysis.blurhash).toEqual(expect.any(String));
    expect(decode(analysis.blurhash, 16, 16)).toHaveLength(16 * 16 * 4);
    expect(DEFAULT_BLURHASH_COMPONENTS).toEqual({ x: 3, y: 2 });
  });

  it('honours explicit components instead of the smoother default', async () => {
    const png = await makePng(16, 16, () => BRAND);

    const smooth = await analyzeCoverImage(png);
    const detailed = await analyzeCoverImage(png, { x: 9, y: 9 });

    expect(detailed.blurhash).not.toBe(smooth.blurhash);
  });

  it('defaults to linear-light encoding when the flag is absent', async () => {
    const png = await makePng(16, 16, (x) => (x < 8 ? RED : BLUE));

    const omitted = await analyzeCoverImage(png, { x: 3, y: 2 });
    const explicit = await analyzeCoverImage(png, {
      linear: true,
      x: 3,
      y: 2,
    });

    expect(omitted.blurhash).toBe(explicit.blurhash);
  });

  it('honours linear:false by averaging gamma-space colours', async () => {
    // A two-tone image is required: a uniform colour encodes identically in
    // either space, while mixing exposes the difference.
    const png = await makePng(16, 16, (x) => (x < 8 ? RED : BLUE));

    const linear = await analyzeCoverImage(png, { linear: true, x: 3, y: 2 });
    const gamma = await analyzeCoverImage(png, { linear: false, x: 3, y: 2 });

    expect(gamma.blurhash).not.toBe(linear.blurhash);
  });
});

describe('dominantColor', () => {
  it('averages the pixels inside the winning quantized bucket', async () => {
    const png = await makePng(2, 2, (x) =>
      x === 0 ? [10, 20, 30] : [12, 22, 31],
    );
    const image = await decodeToRgba(png);

    expect(dominantColor(image, 0, 0, image.width, image.height)).toBe(
      '#0b151f',
    );
  });

  it('rejects an empty region', async () => {
    const png = await makePng(1, 1, () => BLACK);
    const image = await decodeToRgba(png);

    expect(() => dominantColor(image, 0, 0, 0, 0)).toThrow(
      'Cannot analyse colours of an empty image region',
    );
  });
});

describe('analyzeCoverImage failures', () => {
  it('rejects a buffer that is not a decodable image', async () => {
    await expect(
      analyzeCoverImage(Buffer.from('not an image')),
    ).rejects.toThrow();
  });
});
