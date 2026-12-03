import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Repository } from 'typeorm';
import { MinioService } from 'src/minio/minio.service';
import { analyzeCoverImage, CoverImageAnalysis } from './cover-analysis';
import { CoversService } from './covers.service';
import { CoverEntity } from './entities/cover.entity';

jest.mock('./cover-analysis', () => {
  const actual = jest.requireActual('./cover-analysis');
  return { ...actual, analyzeCoverImage: jest.fn() };
});

const mockedAnalyzeCoverImage = analyzeCoverImage as jest.MockedFunction<
  typeof analyzeCoverImage
>;

const CREATED_AT = new Date('2026-12-03T10:00:00.000Z');

const makeEntity = (overrides: Partial<CoverEntity> = {}): CoverEntity => ({
  id: 'cover-1',
  fileName: 'cover.jpg',
  label: null,
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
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
    count: jest.Mock;
    create: jest.Mock;
    find: jest.Mock;
    findOne: jest.Mock;
    save: jest.Mock;
  };
  let minioService: {
    buildFileUrl: jest.Mock;
    readThumbnailOrOriginal: jest.Mock;
  };
  let service: CoversService;

  beforeEach(() => {
    repository = {
      count: jest.fn(),
      create: jest.fn((value: unknown) => value),
      find: jest.fn(),
      findOne: jest.fn(),
      save: jest.fn(),
    };
    minioService = {
      buildFileUrl: jest.fn(
        (fileName: string) => `https://files.test/files/${fileName}`,
      ),
      readThumbnailOrOriginal: jest.fn().mockResolvedValue(Buffer.from('img')),
    };
    service = new CoversService(
      repository as unknown as Repository<CoverEntity>,
      minioService as unknown as MinioService,
    );
    mockedAnalyzeCoverImage.mockReset();
    mockedAnalyzeCoverImage.mockResolvedValue(ANALYSIS);
  });

  describe('create', () => {
    it('computes and persists colours + blurhash on first use', async () => {
      const saved = makeEntity({
        bottomColor: ANALYSIS.bottomColor,
        blurhash: ANALYSIS.blurhash,
        primaryColor: ANALYSIS.primaryColor,
      });
      repository.findOne.mockResolvedValue(null);
      repository.save.mockResolvedValue(saved);

      const result = await service.create({ fileName: 'cover.jpg' });

      expect(result.created).toBe(true);
      expect(repository.create).toHaveBeenCalledWith({
        fileName: 'cover.jpg',
        label: null,
        ...ANALYSIS,
      });
      expect(result.cover).toMatchObject({
        id: saved.id,
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
        label: null,
        primaryColor: '#333333',
        bottomColor: '#444444',
        blurhash: 'computed-hash',
        createdAt: CREATED_AT.toISOString(),
      });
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
        ...ANALYSIS,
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

      expect(repository.save).toHaveBeenCalledWith(
        expect.objectContaining({ fileName: 'new-cover.jpg' }),
      );
      expect(result).toMatchObject({
        fileName: 'new-cover.jpg',
        primaryColor: ANALYSIS.primaryColor,
        bottomColor: ANALYSIS.bottomColor,
        blurhash: ANALYSIS.blurhash,
      });
      expect(mockedAnalyzeCoverImage).toHaveBeenCalledWith(expect.any(Buffer), {
        x: 3,
        y: 2,
      });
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

    it('returns the default page envelope (limit 30, offset 0)', async () => {
      repository.find.mockResolvedValue([makeEntity(), second]);
      repository.count.mockResolvedValue(2);

      const result = await service.findAll({});

      expect(result.total).toBe(2);
      expect(result.limit).toBe(30);
      expect(result.offset).toBe(0);
      expect(result.items).toHaveLength(2);
      expect(result.items[0]).toMatchObject({
        id: 'cover-1',
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
      });
      expect(result.items[1]).toMatchObject({
        id: 'cover-2',
        fileName: 'second.jpg',
        label: 'Рождество',
        fileUrl: 'https://files.test/files/second.jpg',
      });
      expect(repository.find).toHaveBeenCalledWith({
        where: undefined,
        skip: 0,
        take: 30,
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      expect(repository.count).toHaveBeenCalledWith({ where: undefined });
    });

    it('applies the requested offset and limit to the page', async () => {
      repository.find.mockResolvedValue([second]);
      repository.count.mockResolvedValue(57);

      const result = await service.findAll({ limit: 10, offset: 40 });

      expect(repository.find).toHaveBeenCalledWith({
        where: undefined,
        skip: 40,
        take: 10,
        order: { createdAt: 'DESC', id: 'DESC' },
      });
      expect(result.total).toBe(57);
      expect(result.limit).toBe(10);
      expect(result.offset).toBe(40);
      expect(result.items).toHaveLength(1);
    });

    it('pages a deterministic newest-first order without gaps or duplicates', async () => {
      const newest = makeEntity({
        id: 'cover-3',
        createdAt: new Date('2026-12-03T12:00:00.000Z'),
      });
      const middle = makeEntity({
        id: 'cover-2',
        createdAt: new Date('2026-12-03T11:00:00.000Z'),
      });
      const oldest = makeEntity({
        id: 'cover-1',
        createdAt: new Date('2026-12-03T10:00:00.000Z'),
      });
      const ordered = [newest, middle, oldest];

      // The mocked repository honours the same ORDER BY/skip/take the service
      // asks for, so walking the pages covers every row exactly once.
      repository.find.mockImplementation(
        (options: {
          skip: number;
          take: number;
          order: { createdAt: string; id: string };
        }) => {
          expect(options.order).toEqual({ createdAt: 'DESC', id: 'DESC' });
          return Promise.resolve(
            ordered.slice(options.skip, options.skip + options.take),
          );
        },
      );
      repository.count.mockResolvedValue(3);

      const first = await service.findAll({ limit: 1, offset: 0 });
      const second = await service.findAll({ limit: 1, offset: 1 });
      const third = await service.findAll({ limit: 1, offset: 2 });

      expect(
        [...first.items, ...second.items, ...third.items].map(
          (cover) => cover.id,
        ),
      ).toEqual(['cover-3', 'cover-2', 'cover-1']);
      expect([first.total, second.total, third.total]).toEqual([3, 3, 3]);
    });

    it('clamps limit to 1..100 and offset to >= 0', async () => {
      repository.find.mockResolvedValue([]);
      repository.count.mockResolvedValue(0);

      await service.findAll({ limit: 500, offset: -3 });
      expect(repository.find).toHaveBeenLastCalledWith({
        where: undefined,
        skip: 0,
        take: 100,
        order: { createdAt: 'DESC', id: 'DESC' },
      });

      await service.findAll({ limit: 0 });
      expect(repository.find).toHaveBeenLastCalledWith({
        where: undefined,
        skip: 0,
        take: 1,
        order: { createdAt: 'DESC', id: 'DESC' },
      });

      await service.findAll({ limit: 7, offset: 0 });
      expect(repository.find).toHaveBeenLastCalledWith({
        where: undefined,
        skip: 0,
        take: 7,
        order: { createdAt: 'DESC', id: 'DESC' },
      });
    });

    it('returns an empty page when nothing matches', async () => {
      repository.find.mockResolvedValue([]);
      repository.count.mockResolvedValue(0);

      const result = await service.findAll({ query: 'нет такой' });

      expect(result).toEqual({ items: [], total: 0, limit: 30, offset: 0 });
    });

    it('searches label and fileName with a literal escaped pattern', async () => {
      repository.find.mockResolvedValue([makeEntity()]);
      repository.count.mockResolvedValue(1);

      await service.findAll({ query: '  Пас%_ха  ' });

      const options = repository.find.mock.calls[0][0] as {
        where: Array<
          Record<string, { _objectLiteralParameters?: { pattern?: string } }>
        >;
      };
      expect(options.where).toHaveLength(2);
      const labelCondition = options.where[0].label;
      const fileNameCondition = options.where[1].fileName;
      expect(labelCondition._objectLiteralParameters?.pattern).toBe(
        '%Пас!%!_ха%',
      );
      expect(fileNameCondition._objectLiteralParameters?.pattern).toBe(
        '%Пас!%!_ха%',
      );
      expect(repository.count).toHaveBeenCalledWith({ where: options.where });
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
