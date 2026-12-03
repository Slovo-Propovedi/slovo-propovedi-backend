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
        ...ANALYSIS,
      });
      expect(result.cover).toMatchObject({
        id: saved.id,
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
        primaryColor: '#333333',
        bottomColor: '#444444',
        blurhash: 'computed-hash',
        createdAt: CREATED_AT.toISOString(),
      });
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
    it('maps every stored cover to the response shape', async () => {
      const second = makeEntity({
        bottomColor: '#333333',
        fileName: 'second.jpg',
        id: 'cover-2',
        primaryColor: '#444444',
      });
      repository.find.mockResolvedValue([makeEntity(), second]);

      const result = await service.findAll();

      expect(result).toHaveLength(2);
      expect(result[0]).toMatchObject({
        id: 'cover-1',
        fileName: 'cover.jpg',
        fileUrl: 'https://files.test/files/cover.jpg',
      });
      expect(result[1]).toMatchObject({
        id: 'cover-2',
        fileName: 'second.jpg',
        fileUrl: 'https://files.test/files/second.jpg',
      });
      expect(repository.find).toHaveBeenCalledWith();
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
