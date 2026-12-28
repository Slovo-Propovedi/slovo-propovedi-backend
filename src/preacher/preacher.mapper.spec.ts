import { CoverEntity } from 'src/covers/entities/cover.entity';
import { PreacherEntity } from './entities/preacher.entity';
import { distinctPreachers, toPreacherResponse } from './preacher.mapper';

const buildFileUrl = (fileName: string) =>
  `https://files.test/files/${fileName}`;

const makePreacher = (
  overrides: Partial<PreacherEntity> = {},
): PreacherEntity =>
  ({
    id: '019b8000-0000-7000-8000-000000000001',
    name: 'Иван Иванов',
    coverId: null,
    cover: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  }) as PreacherEntity;

const makeCover = (fileName: string): CoverEntity =>
  ({
    id: '019b8000-0000-7000-8000-000000000009',
    fileName,
    label: null,
    primaryColor: '#111111',
    bottomColor: '#222222',
    blurhash: null,
    fileUploadedAt: null,
    imageWidth: null,
    imageHeight: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
  }) as CoverEntity;

describe('preacher.mapper', () => {
  describe('toPreacherResponse', () => {
    it('projects id, name and avatar from the cover URL', () => {
      const preacher = makePreacher({ cover: makeCover('face.jpg') });

      expect(toPreacherResponse(preacher, buildFileUrl)).toEqual({
        id: preacher.id,
        name: 'Иван Иванов',
        avatar: 'https://files.test/files/face.jpg',
      });
    });

    it('projects a null avatar when the preacher has no cover', () => {
      expect(toPreacherResponse(makePreacher(), buildFileUrl)).toEqual({
        id: '019b8000-0000-7000-8000-000000000001',
        name: 'Иван Иванов',
        avatar: null,
      });
    });
  });

  describe('distinctPreachers', () => {
    it('deduplicates preachers by id and sorts by name ASC then id ASC', () => {
      const антоний2 = makePreacher({
        id: '019b8000-0000-7000-8000-000000000003',
        name: 'Антоний',
      });
      const антоний1 = makePreacher({
        id: '019b8000-0000-7000-8000-000000000002',
        name: 'Антоний',
      });
      const иоанн = makePreacher({
        id: '019b8000-0000-7000-8000-000000000001',
        name: 'Иоанн',
      });
      const joins = [
        { preacher: иоанн },
        { preacher: антоний2 },
        { preacher: антоний1 },
        { preacher: антоний2 },
      ];

      expect(distinctPreachers(joins, buildFileUrl)).toEqual([
        { id: антоний1.id, name: 'Антоний', avatar: null },
        { id: антоний2.id, name: 'Антоний', avatar: null },
        { id: иоанн.id, name: 'Иоанн', avatar: null },
      ]);
    });

    it('returns an empty projection for absent or empty joins', () => {
      expect(distinctPreachers(undefined, buildFileUrl)).toEqual([]);
      expect(distinctPreachers([], buildFileUrl)).toEqual([]);
    });

    it('fails fast when a join has no loaded preacher relation', () => {
      expect(() =>
        distinctPreachers([{ preacher: null }], buildFileUrl),
      ).toThrow('Preacher join has no preacher relation loaded');
    });
  });
});
