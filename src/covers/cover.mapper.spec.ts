import { CoverEntity } from './entities/cover.entity';
import { resolveArtwork, toNullableCoverResponse } from './cover.mapper';

const CREATED_AT = new Date('2026-12-03T10:00:00.000Z');
const FILE_UPLOADED_AT = new Date('2026-12-01T08:30:00.000Z');

const buildFileUrl = (fileName: string) =>
  `https://files.test/files/${fileName}`;

const cover: CoverEntity = {
  id: 'cover-1',
  fileName: 'cover.jpg',
  label: 'Пасха',
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
  fileUploadedAt: FILE_UPLOADED_AT,
  imageWidth: 1200,
  imageHeight: 800,
  createdAt: CREATED_AT,
};

describe('cover mapper', () => {
  it('maps an entity to the response shape with a derived fileUrl', () => {
    expect(toNullableCoverResponse(cover, buildFileUrl)).toEqual({
      id: 'cover-1',
      fileName: 'cover.jpg',
      fileUrl: 'https://files.test/files/cover.jpg',
      label: 'Пасха',
      primaryColor: '#111111',
      bottomColor: '#222222',
      blurhash: 'blurhash',
      fileUploadedAt: FILE_UPLOADED_AT.toISOString(),
      imageWidth: 1200,
      imageHeight: 800,
      createdAt: CREATED_AT.toISOString(),
    });
  });

  it('maps unknown image dimensions to null', () => {
    const noDimensions = { ...cover, imageHeight: null, imageWidth: null };

    expect(toNullableCoverResponse(noDimensions, buildFileUrl)).toMatchObject({
      imageHeight: null,
      imageWidth: null,
    });
  });

  it('maps an unknown upload date to null', () => {
    const noDate = { ...cover, fileUploadedAt: null };

    expect(
      toNullableCoverResponse(noDate, buildFileUrl)?.fileUploadedAt,
    ).toBeNull();
  });

  it('maps a missing relation to null', () => {
    expect(toNullableCoverResponse(null, buildFileUrl)).toBeNull();
    expect(toNullableCoverResponse(undefined, buildFileUrl)).toBeNull();
  });

  it('derives artwork from the cover URL when a cover is set', () => {
    const response = toNullableCoverResponse(cover, buildFileUrl);

    expect(resolveArtwork('legacy-artwork', response)).toBe(
      'https://files.test/files/cover.jpg',
    );
  });

  it('falls back to the stored artwork when no cover is set', () => {
    expect(resolveArtwork('legacy-artwork', null)).toBe('legacy-artwork');
  });
});
