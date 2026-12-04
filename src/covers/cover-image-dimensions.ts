import sharp from 'sharp';

/** Pixel dimensions of the original (NOT preview) cover image. */
export interface CoverImageDimensions {
  imageWidth: number;
  imageHeight: number;
}

/**
 * Reads the ORIGINAL image's pixel dimensions from its header.
 *
 * The blurhash placeholder is decoded by clients at exactly this aspect, so the
 * reported sides must match what is DISPLAYED: EXIF orientations 5–8 rotate the
 * image by 90°, which swaps width and height.
 *
 * Returns `null` when the decoder reports no dimensions (an unreadable header);
 * the caller keeps the columns NULL so the backfill can retry later.
 */
export const readCoverImageDimensions = async (
  image: Buffer,
): Promise<CoverImageDimensions | null> => {
  const { height, orientation, width } = await sharp(image).metadata();
  if (!width || !height) {
    return null;
  }

  const isRotated = orientation !== undefined && orientation >= 5;
  return isRotated
    ? { imageHeight: width, imageWidth: height }
    : { imageHeight: height, imageWidth: width };
};
