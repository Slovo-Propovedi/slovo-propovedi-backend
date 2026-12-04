import sharp from 'sharp';
import { readCoverImageDimensions } from './cover-image-dimensions';

const makeImage = (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: { background: '#333333', channels: 3, height, width },
  })
    .png()
    .toBuffer();

describe('readCoverImageDimensions', () => {
  it('reports the original pixel dimensions of the image', async () => {
    const image = await makeImage(40, 20);

    await expect(readCoverImageDimensions(image)).resolves.toEqual({
      imageHeight: 20,
      imageWidth: 40,
    });
  });

  it('swaps the sides for a 90-degree EXIF rotation', async () => {
    // Orientation 6 displays the 40x20 shape as 20x40; the placeholder must
    // follow the DISPLAYED aspect, not the stored header order.
    const rotated = await sharp(await makeImage(40, 20))
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    await expect(readCoverImageDimensions(rotated)).resolves.toEqual({
      imageHeight: 40,
      imageWidth: 20,
    });
  });

  it('keeps the header order for a non-rotating orientation', async () => {
    const upright = await sharp(await makeImage(40, 20))
      .jpeg()
      .withMetadata({ orientation: 1 })
      .toBuffer();

    await expect(readCoverImageDimensions(upright)).resolves.toEqual({
      imageHeight: 20,
      imageWidth: 40,
    });
  });

  it('rejects a buffer that is not a decodable image', async () => {
    await expect(
      readCoverImageDimensions(Buffer.from('not an image')),
    ).rejects.toThrow();
  });
});
