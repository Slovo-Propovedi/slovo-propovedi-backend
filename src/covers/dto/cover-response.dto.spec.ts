import { CoverResponseDto } from './cover-response.dto';

const COVER = {
  id: '123e4567-e89b-12d3-a456-426614174000',
  fileName: 'cover.jpg',
  fileUrl: 'https://files.test/files/cover.jpg',
  label: null,
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
  fileUploadedAt: '2026-12-01T08:30:00.000Z',
  imageWidth: 1200,
  imageHeight: 800,
  createdAt: '2026-12-03T10:00:00.000Z',
};

describe('CoverResponseDto dimensions', () => {
  it('accepts integer dimensions', () => {
    expect(CoverResponseDto.schema.safeParse(COVER).success).toBe(true);
  });

  it('accepts null dimensions for rows that predate the backfill', () => {
    expect(
      CoverResponseDto.schema.safeParse({
        ...COVER,
        imageHeight: null,
        imageWidth: null,
      }).success,
    ).toBe(true);
  });

  it('rejects fractional dimensions', () => {
    expect(
      CoverResponseDto.schema.safeParse({ ...COVER, imageWidth: 12.5 }).success,
    ).toBe(false);
    expect(
      CoverResponseDto.schema.safeParse({ ...COVER, imageHeight: 0.5 }).success,
    ).toBe(false);
  });

  it('requires both dimensions in every cover response', () => {
    const withoutDimensions: Record<string, unknown> = { ...COVER };
    delete withoutDimensions.imageWidth;
    delete withoutDimensions.imageHeight;

    expect(CoverResponseDto.schema.safeParse(withoutDimensions).success).toBe(
      false,
    );
  });
});
