import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { MinioService } from 'src/minio/minio.service';
import { analyzeCoverImage, CoverImageAnalysis } from './cover-analysis';
import { readCoverImageDimensions } from './cover-image-dimensions';
import { CoversService } from './covers.service';
import { CoverEntity } from './entities/cover.entity';

jest.mock('./cover-analysis', () => {
  const actual = jest.requireActual('./cover-analysis');
  return { ...actual, analyzeCoverImage: jest.fn() };
});

jest.mock('./cover-image-dimensions', () => ({
  readCoverImageDimensions: jest.fn(),
}));

const mockedAnalyzeCoverImage = analyzeCoverImage as jest.MockedFunction<
  typeof analyzeCoverImage
>;

const mockedReadCoverImageDimensions =
  readCoverImageDimensions as jest.MockedFunction<
    typeof readCoverImageDimensions
  >;

const CREATED_AT = new Date('2026-12-03T10:00:00.000Z');
const FILE_UPLOADED_AT = new Date('2026-12-01T08:30:00.000Z');
const DIMENSIONS = { imageHeight: 800, imageWidth: 1200 };

const makeEntity = (overrides: Partial<CoverEntity> = {}): CoverEntity => ({
  id: 'cover-1',
  fileName: 'cover.jpg',
  label: null,
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
  fileUploadedAt: FILE_UPLOADED_AT,
  imageWidth: 100,
  imageHeight: 50,
  createdAt: CREATED_AT,
  ...overrides,
});

const ANALYSIS: CoverImageAnalysis = {
  primaryColor: '#333333',
  bottomColor: '#444444',
  blurhash: 'computed-hash',
};

describe('CoversService', () => {
  let repository: {
    create: jest.Mock;
    createQueryBuilder: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
  };
  let minioService: {
    buildFileUrl: jest.Mock;
    getObjectLastModified: jest.Mock;
    readOriginal: jest.Mock;
    readThumbnailOrOriginal: jest.Mock;
  };
  let service: CoversService;

  beforeEach(() => {
    repository = {
      create: jest.fn((value: unknown) => value),
      createQueryBuilder: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
    };
    minioService = {
      buildFileUrl: jest.fn(
        (fileName: string) => `https://files.test/files/${fileName}`,
      ),
      getObjectLastModified: jest.fn().mockResolvedValue(FILE_UPLOADED_AT),
      readOriginal: jest.fn().mockResolvedValue(Buffer.from('original')),
      readThumbnailOrOriginal: jest.fn().mockResolvedValue(Buffer.from('img')),
    };
    service = new CoversService(
      repository as unknown as Repository<CoverEntity>,
      minioService as unknown as MinioService,
    );
    mockedAnalyzeCoverImage.mockReset();
    mockedAnalyzeCoverImage.mockResolvedValue(ANALYSIS);
    mockedReadCoverImageDimensions.mockReset();
    mockedReadCoverImageDimensions.mockResolvedValue(DIMENSIONS);
  });

  describe('create', () => {
    it('computes and persists colours + blurhash on first use', async () => {
      const saved = makeEntity({
        bottomColor: ANALYSIS.bottomColor,
        blurhash: ANALYSIS.blurhash,
        imageHeight: DIMENSIONS.imageHeight,
        imageWidth: DIMENSIONS.imageWidth,
        primaryColor: ANALYSIS.primaryColor,
      });
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(saved);

      const result = await service.create({ fileName: 'cover.jpg' });

      expect(result.created).toBe(true);
      expect(minioService.getObjectLastModified).toHaveBeenCalledWith(
        'cover.jpg',
      );
      expect(repository.create).toHaveBeenCalledWith({
        fileName: 'cover.jpg',
        label: null,
        fileUploadedAt: FILE_UPLOADED_AT,
        ...ANALYSIS,
        ...DIMENSIONS,
      });
      expect(result.cover).toMatchObject({
        id: saved.id,
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
        label: null,
        primaryColor: '#333333',
        bottomColor: '#444444',
        blurhash: 'computed-hash',
        fileUploadedAt: FILE_UPLOADED_AT.toISOString(),
        imageWidth: 1200,
        imageHeight: 800,
        createdAt: CREATED_AT.toISOString(),
      });
    });

    it('reads and persists the original image dimensions', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(makeEntity(DIMENSIONS));

      await service.create({ fileName: 'cover.jpg' });

      expect(minioService.readOriginal).toHaveBeenCalledWith('cover.jpg');
      expect(mockedReadCoverImageDimensions).toHaveBeenCalledWith(
        Buffer.from('original'),
      );
      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ imageHeight: 800, imageWidth: 1200 }),
      );
    });

    it('keeps the dimensions NULL when the original header is unreadable', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(
        makeEntity({ imageHeight: null, imageWidth: null }),
      );
      minioService.readOriginal.mockRejectedValue(new Error('NoSuchKey'));

      await service.create({ fileName: 'cover.jpg' });

      expect(repository.create).toHaveBeenCalledWith(
        expect.objectContaining({ imageHeight: null, imageWidth: null }),
      );
    });

    it('persists an optional label on create', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(makeEntity({ label: 'Пасха' }));

      const result = await service.create({
        fileName: 'cover.jpg',
        label: 'Пасха',
      });

      expect(repository.create).toHaveBeenCalledWith({
        fileName: 'cover.jpg',
        label: 'Пасха',
        fileUploadedAt: FILE_UPLOADED_AT,
        ...ANALYSIS,
        ...DIMENSIONS,
      });
      expect(result.cover.label).toBe('Пасха');
    });

    it('uses the smoother 3x2 blurhash default when components are omitted', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(makeEntity());

      await service.create({ fileName: 'cover.jpg' });

      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 3,
        y: 2,
      });
    });

    it('passes explicit blurhash components through', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(makeEntity());

      await service.create({
        blurhashComponents: { x: 9, y: 9 },
        fileName: 'cover.jpg',
      });

      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 9,
        y: 9,
      });
    });

    it('passes the linear flag through to the encoder', async () => {
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(makeEntity());

      await service.create({
        blurhashComponents: { linear: false, x: 3, y: 2 },
        fileName: 'cover.jpg',
      });

      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        linear: false,
        x: 3,
        y: 2,
      });
    });

    it('is idempotent by fileName: an existing row is returned as is', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);

      const result = await service.create({ fileName: 'cover.jpg' });

      expect(result.created).toBe(false);
      expect(result.cover.id).toBe(existing.id);
      expect(mockedAnalyzeCoverImage).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('fails fast when the stored image does not exist', async () => {
      repository.findOne.mockResolvedValue(null);
      minioService.readThumbnailOrOriginal.mockRejectedValue(
        new Error('NoSuchKey'),
      );

      await expect(
        service.create({ fileName: 'cover.jpg' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockedAnalyzeCoverImage).not.toHaveBeenCalled();
    });

    it('rejects a fileName that is not an image', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(
        service.create({ fileName: 'audio.mp3' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(minioService.readThumbnailOrOriginal).not.toHaveBeenCalled();
    });
  });

  describe('recalculate', () => {
    it('returns recomputed values without persisting them', async () => {
      repository.findOne.mockResolvedValue(makeEntity());

      const result = await service.recalculate('cover-1', { x: 5, y: 5 });

      expect(repository.save).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        id: 'cover-1',
        fileName: 'cover.jpg',
        primaryColor: ANALYSIS.primaryColor,
        bottomColor: ANALYSIS.bottomColor,
        blurhash: ANALYSIS.blurhash,
      });
      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 5,
        y: 5,
      });
    });

    it('uses the 3x2 default when the body carries no components', async () => {
      repository.findOne.mockResolvedValue(makeEntity());

      await service.recalculate('cover-1');

      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 3,
        y: 2,
      });
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('404s for an unknown cover', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(service.recalculate('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('persists the provided colours and returns the saved row', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const result = await service.update('cover-1', {
        bottomColor: '#abcdef',
        primaryColor: '#123456',
      });

      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          bottomColor: '#abcdef',
          primaryColor: '#123456',
        }),
      );
      expect(result.bottomColor).toBe('#abcdef');
      expect(result.primaryColor).toBe('#123456');
    });

    it('clears a colour with an explicit null and keeps absent keys untouched', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const result = await service.update('cover-1', { primaryColor: null });

      expect(result.primaryColor).toBeNull();
      expect(result.bottomColor).toBe('#222222');
    });

    it('sets a label and clears it with an explicit null', async () => {
      const existing = makeEntity({ label: 'Старое' });
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const renamed = await service.update('cover-1', { label: 'Новое' });
      expect(renamed.label).toBe('Новое');

      const cleared = await service.update('cover-1', { label: null });
      expect(cleared.label).toBeNull();
    });

    it('persists a provided BlurHash and keeps an absent one untouched', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const saved = await service.update('cover-1', {
        blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      });

      expect(saved.blurhash).toBe('LEHV6nWB2yk8pyo0adR*.7kCMdnj');

      const untouched = await service.update('cover-1', {
        primaryColor: '#abcdef',
      });
      expect(untouched.blurhash).toBe(existing.blurhash);
    });

    it('recomputes and persists colours + blurhash when fileName swaps the image', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const result = await service.update('cover-1', {
        fileName: 'new-cover.jpg',
      });

      expect(minioService.getObjectLastModified).toHaveBeenCalledWith(
        'new-cover.jpg',
      );
      expect(minioService.readOriginal).toHaveBeenCalledWith('new-cover.jpg');
      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: 'new-cover.jpg',
          fileUploadedAt: FILE_UPLOADED_AT,
          imageHeight: 800,
          imageWidth: 1200,
        }),
      );
      expect(result).toMatchObject({
        fileName: 'new-cover.jpg',
        primaryColor: ANALYSIS.primaryColor,
        bottomColor: ANALYSIS.bottomColor,
        blurhash: ANALYSIS.blurhash,
        fileUploadedAt: FILE_UPLOADED_AT.toISOString(),
        imageWidth: 1200,
        imageHeight: 800,
      });
      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 3,
        y: 2,
      });
    });

    it('keeps the stored dimensions when no image is swapped', async () => {
      const existing = makeEntity({ imageHeight: 50, imageWidth: 100 });
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const result = await service.update('cover-1', {
        primaryColor: '#abcdef',
      });

      expect(minioService.readOriginal).not.toHaveBeenCalled();
      expect(result).toMatchObject({ imageHeight: 50, imageWidth: 100 });
    });

    it('applies explicit colours after the image recompute', async () => {
      const existing = makeEntity();
      repository.findOne.mockResolvedValue(existing);
      repository.save.mockImplementation((value: CoverEntity) =>
        Promise.resolve(value),
      );

      const result = await service.update('cover-1', {
        bottomColor: '#abcdef',
        fileName: 'new-cover.jpg',
      });

      expect(result.primaryColor).toBe(ANALYSIS.primaryColor);
      expect(result.bottomColor).toBe('#abcdef');
    });

    it('404s when the replacement file does not exist in storage', async () => {
      repository.findOne.mockResolvedValue(makeEntity());
      minioService.readThumbnailOrOriginal.mockRejectedValue(
        new Error('NoSuchKey'),
      );

      await expect(
        service.update('cover-1', { fileName: 'missing.jpg' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(repository.save).not.toHaveBeenCalled();
    });

    it('rejects a replacement file that is not an image', async () => {
      repository.findOne.mockResolvedValue(makeEntity());

      await expect(
        service.update('cover-1', { fileName: 'audio.mp3' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(minioService.readThumbnailOrOriginal).not.toHaveBeenCalled();
    });

    it('409s when the replacement file already has another cover', async () => {
      const other = makeEntity({ fileName: 'taken.jpg', id: 'cover-2' });
      repository.findOne.mockImplementation(
        (options: { where: { fileName?: string } }) =>
          Promise.resolve(
            options.where.fileName === 'taken.jpg' ? other : makeEntity(),
          ),
      );

      await expect(
        service.update('cover-1', { fileName: 'taken.jpg' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(repository.save).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    const second = makeEntity({
      bottomColor: '#333333',
      fileName: 'second.jpg',
      id: 'cover-2',
      label: 'Рождество',
      primaryColor: '#444444',
    });

    let queryBuilder: {
      addOrderBy: jest.Mock;
      getManyAndCount: jest.Mock;
      orderBy: jest.Mock;
      skip: jest.Mock;
      take: jest.Mock;
      where: jest.Mock;
    };

    beforeEach(() => {
      queryBuilder = {
        addOrderBy: jest.fn(),
        getManyAndCount: jest.fn(),
        orderBy: jest.fn(),
        skip: jest.fn(),
        take: jest.fn(),
        where: jest.fn(),
      };
      for (const method of [
        'addOrderBy',
        'orderBy',
        'skip',
        'take',
        'where',
      ] as const) {
        queryBuilder[method].mockReturnValue(queryBuilder);
      }
      repository.createQueryBuilder.mockReturnValue(queryBuilder);
    });

    it('defaults to the newest uploads and the default page envelope', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([
        [makeEntity(), second],
        2,
      ]);

      const result = await service.findAll({});

      expect(repository.createQueryBuilder).toHaveBeenCalledWith('cover');
      expect(queryBuilder.where).not.toHaveBeenCalled();
      expect(queryBuilder.orderBy).toHaveBeenCalledWith(
        'cover.file_uploaded_at',
        'DESC',
        'NULLS LAST',
      );
      expect(queryBuilder.addOrderBy).toHaveBeenCalledWith('cover.id', 'DESC');
      expect(queryBuilder.skip).toHaveBeenCalledWith(0);
      expect(queryBuilder.take).toHaveBeenCalledWith(30);
      expect(result.total).toBe(2);
      expect(result.limit).toBe(30);
      expect(result.offset).toBe(0);
      expect(result.items[0]).toMatchObject({
        id: 'cover-1',
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
        fileUploadedAt: FILE_UPLOADED_AT.toISOString(),
      });
      expect(result.items[1]).toMatchObject({
        id: 'cover-2',
        fileName: 'second.jpg',
        label: 'Рождество',
        fileUrl: 'https://files.test/files/second.jpg',
      });
    });

    it('applies the requested offset and limit to the page', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[second], 57]);

      const result = await service.findAll({ limit: 10, offset: 40 });

      expect(queryBuilder.skip).toHaveBeenCalledWith(40);
      expect(queryBuilder.take).toHaveBeenCalledWith(10);
      expect(result.total).toBe(57);
      expect(result.limit).toBe(10);
      expect(result.offset).toBe(40);
      expect(result.items).toHaveLength(1);
    });

    it('sorts by name case-insensitively with the id tiebreaker', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

      await service.findAll({ sortBy: 'name' });

      expect(queryBuilder.orderBy).toHaveBeenCalledWith(
        'LOWER(COALESCE(cover.label, cover.file_name))',
        'ASC',
      );
      expect(queryBuilder.addOrderBy).toHaveBeenCalledWith('cover.id', 'ASC');
    });

    it('sorts by uuid descending (newest uuidv7 first)', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

      await service.findAll({ sortBy: 'id' });

      expect(queryBuilder.orderBy).toHaveBeenCalledWith('cover.id', 'DESC');
      expect(queryBuilder.addOrderBy).not.toHaveBeenCalled();
    });

    it.each([
      {
        expectedTiebreaker: ['cover.id', 'ASC'],
        order: 'asc',
        sortBy: 'name',
        primary: ['LOWER(COALESCE(cover.label, cover.file_name))', 'ASC'],
      },
      {
        expectedTiebreaker: ['cover.id', 'DESC'],
        order: 'desc',
        sortBy: 'name',
        primary: ['LOWER(COALESCE(cover.label, cover.file_name))', 'DESC'],
      },
      {
        expectedTiebreaker: ['cover.id', 'ASC'],
        order: 'asc',
        sortBy: 'uploadedAt',
        primary: ['cover.file_uploaded_at', 'ASC', 'NULLS LAST'],
      },
      {
        expectedTiebreaker: ['cover.id', 'DESC'],
        order: 'desc',
        sortBy: 'uploadedAt',
        primary: ['cover.file_uploaded_at', 'DESC', 'NULLS LAST'],
      },
      {
        expectedTiebreaker: undefined,
        order: 'asc',
        sortBy: 'id',
        primary: ['cover.id', 'ASC'],
      },
      {
        expectedTiebreaker: undefined,
        order: 'desc',
        sortBy: 'id',
        primary: ['cover.id', 'DESC'],
      },
    ] as const)(
      'applies order=$order to sortBy=$sortBy and mirrors it in the tiebreaker',
      async ({ expectedTiebreaker, order, primary, sortBy }) => {
        queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

        await service.findAll({ order, sortBy });

        expect(queryBuilder.orderBy).toHaveBeenCalledWith(...primary);
        if (expectedTiebreaker) {
          expect(queryBuilder.addOrderBy).toHaveBeenCalledWith(
            ...expectedTiebreaker,
          );
        } else {
          expect(queryBuilder.addOrderBy).not.toHaveBeenCalled();
        }
      },
    );

    it.each([
      {
        expectedTiebreaker: ['cover.id', 'DESC'],
        sortBy: 'uploadedAt',
        primary: ['cover.file_uploaded_at', 'DESC', 'NULLS LAST'],
      },
      {
        expectedTiebreaker: ['cover.id', 'ASC'],
        sortBy: 'name',
        primary: ['LOWER(COALESCE(cover.label, cover.file_name))', 'ASC'],
      },
      {
        expectedTiebreaker: undefined,
        sortBy: 'id',
        primary: ['cover.id', 'DESC'],
      },
    ] as const)(
      'keeps the default $sortBy direction when order is absent',
      async ({ expectedTiebreaker, primary, sortBy }) => {
        queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

        await service.findAll({ sortBy });

        expect(queryBuilder.orderBy).toHaveBeenCalledWith(...primary);
        if (expectedTiebreaker) {
          expect(queryBuilder.addOrderBy).toHaveBeenCalledWith(
            ...expectedTiebreaker,
          );
        } else {
          expect(queryBuilder.addOrderBy).not.toHaveBeenCalled();
        }
      },
    );

    it('keeps the page envelope unchanged when order is set', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

      const result = await service.findAll({
        limit: 5,
        offset: 10,
        order: 'asc',
      });

      expect(result).toEqual({
        items: [expect.objectContaining({ id: 'cover-1' })],
        total: 1,
        limit: 5,
        offset: 10,
      });
    });

    it('keeps upload-date paging deterministic without gaps or duplicates', async () => {
      const newest = makeEntity({
        id: 'cover-3',
        fileUploadedAt: new Date('2026-12-03T12:00:00.000Z'),
      });
      const middle = makeEntity({
        id: 'cover-2',
        fileUploadedAt: new Date('2026-12-03T11:00:00.000Z'),
      });
      const oldest = makeEntity({
        id: 'cover-1',
        fileUploadedAt: null,
      });
      const ordered = [newest, middle, oldest];
      let pageOffset = 0;
      let pageTake = 0;
      queryBuilder.skip.mockImplementation((value: number) => {
        pageOffset = value;
        return queryBuilder;
      });
      queryBuilder.take.mockImplementation((value: number) => {
        pageTake = value;
        return queryBuilder;
      });
      queryBuilder.getManyAndCount.mockImplementation(() =>
        Promise.resolve([ordered.slice(pageOffset, pageOffset + pageTake), 3]),
      );

      const first = await service.findAll({ limit: 1, offset: 0 });
      const secondPage = await service.findAll({ limit: 1, offset: 1 });
      const third = await service.findAll({ limit: 1, offset: 2 });

      expect(
        [...first.items, ...secondPage.items, ...third.items].map(
          (cover) => cover.id,
        ),
      ).toEqual(['cover-3', 'cover-2', 'cover-1']);
      expect([first.total, secondPage.total, third.total]).toEqual([3, 3, 3]);
    });

    it('clamps limit to 1..100 and offset to >= 0', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      await service.findAll({ limit: 500, offset: -3 });
      expect(queryBuilder.skip).toHaveBeenLastCalledWith(0);
      expect(queryBuilder.take).toHaveBeenLastCalledWith(100);

      await service.findAll({ limit: 0 });
      expect(queryBuilder.skip).toHaveBeenLastCalledWith(0);
      expect(queryBuilder.take).toHaveBeenLastCalledWith(1);

      await service.findAll({ limit: 7, offset: 0 });
      expect(queryBuilder.take).toHaveBeenLastCalledWith(7);
    });

    it('returns an empty page when nothing matches', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[], 0]);

      const result = await service.findAll({ query: 'нет такой' });

      expect(result).toEqual({ items: [], total: 0, limit: 30, offset: 0 });
    });

    it('searches label and fileName with a literal escaped pattern', async () => {
      queryBuilder.getManyAndCount.mockResolvedValue([[makeEntity()], 1]);

      await service.findAll({ query: '  Пас%_ха  ' });

      expect(queryBuilder.where).toHaveBeenCalledWith(
        "(cover.label ILIKE :pattern ESCAPE '!' OR cover.file_name ILIKE :pattern ESCAPE '!')",
        { pattern: '%Пас!%!_ха%' },
      );
    });
  });

  describe('findByFileName', () => {
    it('returns the cover for a stored file', async () => {
      repository.findOne.mockResolvedValue(makeEntity());

      const result = await service.findByFileName('cover.jpg');

      expect(repository.findOne).toHaveBeenCalledWith({
        where: { fileName: 'cover.jpg' },
      });
      expect(result?.id).toBe('cover-1');
    });

    it('returns null for a file without a cover', async () => {
      repository.findOne.mockResolvedValue(null);

      await expect(service.findByFileName('missing.jpg')).resolves.toBeNull();
    });
  });

  it('findOne returns null for an unknown id', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.findOne('missing')).resolves.toBeNull();
  });

  it('assertExists fails for an unknown cover', async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.assertExists('missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
