import {
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { CoversService } from 'src/covers/covers.service';
import { CoverEntity } from 'src/covers/entities/cover.entity';
import { MinioService } from 'src/minio/minio.service';
import { SermonService } from 'src/sermon/sermon.service';
import { PlaylistAggregatesService } from 'src/playlist/playlist-aggregates.service';
import { PreacherEntity } from './entities/preacher.entity';
import { PreacherService } from './preacher.service';

const PREACHER_ID = '019b8000-0000-7000-8000-000000000001';
const COVER_ID = '019b8000-0000-7000-8000-000000000002';

const makeCover = (overrides: Partial<CoverEntity> = {}): CoverEntity =>
  ({
    id: COVER_ID,
    fileName: 'avatar.jpg',
    label: null,
    primaryColor: '#111111',
    bottomColor: '#222222',
    blurhash: 'blurhash',
    fileUploadedAt: null,
    imageWidth: null,
    imageHeight: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  }) as CoverEntity;

const makePreacher = (
  overrides: Partial<PreacherEntity> = {},
): PreacherEntity =>
  ({
    id: PREACHER_ID,
    name: 'Иван Иванов',
    coverId: null,
    cover: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    ...overrides,
  }) as PreacherEntity;

describe('PreacherService', () => {
  let service: PreacherService;
  let preacherRepository: {
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    delete: jest.Mock;
    createQueryBuilder: jest.Mock;
  };
  let coversService: { assertExists: jest.Mock; remove: jest.Mock };
  let sermonService: { findAllByPreacher: jest.Mock };
  let minioService: { buildFileUrl: jest.Mock; removeObjectByName: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let playlistAggregatesService: { recalculatePlaylistAggregates: jest.Mock };

  const makeQueryBuilder = (result: [PreacherEntity[], number]) => {
    const queryBuilder = {
      leftJoinAndSelect: jest.fn(),
      where: jest.fn(),
      orderBy: jest.fn(),
      addOrderBy: jest.fn(),
      getManyAndCount: jest.fn().mockResolvedValue(result),
    };
    queryBuilder.leftJoinAndSelect.mockReturnValue(queryBuilder);
    queryBuilder.where.mockReturnValue(queryBuilder);
    queryBuilder.orderBy.mockReturnValue(queryBuilder);
    queryBuilder.addOrderBy.mockReturnValue(queryBuilder);
    preacherRepository.createQueryBuilder.mockReturnValue(queryBuilder);
    return queryBuilder;
  };

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    preacherRepository = {
      create: jest.fn((value: Partial<PreacherEntity>) => makePreacher(value)),
      save: jest.fn(),
      findOne: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    coversService = {
      assertExists: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn(),
    };
    sermonService = {
      findAllByPreacher: jest.fn(),
    };
    minioService = {
      buildFileUrl: jest.fn(
        (fileName: string) => `https://files.test/files/${fileName}`,
      ),
      removeObjectByName: jest.fn(),
    };
    dataSource = { transaction: jest.fn() };
    playlistAggregatesService = {
      recalculatePlaylistAggregates: jest.fn().mockResolvedValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PreacherService,
        {
          provide: getRepositoryToken(PreacherEntity),
          useValue: preacherRepository,
        },
        { provide: CoversService, useValue: coversService },
        { provide: SermonService, useValue: sermonService },
        { provide: MinioService, useValue: minioService },
        { provide: getDataSourceToken(), useValue: dataSource },
        {
          provide: PlaylistAggregatesService,
          useValue: playlistAggregatesService,
        },
      ],
    }).compile();

    service = module.get<PreacherService>(PreacherService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAll', () => {
    it('returns all preachers sorted by name ASC, id ASC without filtering when search is omitted, and total count', async () => {
      const rows = [
        makePreacher({ id: 'id-1', name: 'Андрей' }),
        makePreacher({ id: 'id-2', name: 'Борис' }),
      ];
      const queryBuilder = makeQueryBuilder([rows, 7]);

      const result = await service.findAll();

      expect(preacherRepository.createQueryBuilder).toHaveBeenCalledWith(
        'preacher',
      );
      expect(queryBuilder.leftJoinAndSelect).toHaveBeenCalledWith(
        'preacher.cover',
        'cover',
      );
      expect(queryBuilder.where).not.toHaveBeenCalled();
      expect(queryBuilder.orderBy).toHaveBeenCalledWith('preacher.name', 'ASC');
      expect(queryBuilder.addOrderBy).toHaveBeenCalledWith(
        'preacher.id',
        'ASC',
      );
      expect(result).toEqual({
        preachers: [
          { id: 'id-1', name: 'Андрей', avatar: null },
          { id: 'id-2', name: 'Борис', avatar: null },
        ],
        count: 7,
      });
    });

    it('returns { preachers: [], count: 0 } on an empty result', async () => {
      makeQueryBuilder([[], 0]);

      await expect(service.findAll()).resolves.toEqual({
        preachers: [],
        count: 0,
      });
    });

    it('filters by preacher.name ILIKE with a parameterized substring pattern when search is set', async () => {
      const queryBuilder = makeQueryBuilder([[], 0]);

      await service.findAll('  иван  ');

      expect(queryBuilder.where).toHaveBeenCalledWith(
        "preacher.name ILIKE :pattern ESCAPE '!'",
        { pattern: '%иван%' },
      );
    });

    it('does not filter when search is whitespace only', async () => {
      const queryBuilder = makeQueryBuilder([[], 0]);

      await service.findAll('   ');

      expect(queryBuilder.where).not.toHaveBeenCalled();
    });

    it('escapes LIKE metacharacters (!, %, _) so search matches them literally', async () => {
      const queryBuilder = makeQueryBuilder([[], 0]);

      await service.findAll('100%_!');

      expect(queryBuilder.where).toHaveBeenCalledWith(
        "preacher.name ILIKE :pattern ESCAPE '!'",
        { pattern: '%100!%!_!!%' },
      );
    });

    it('projects avatar from cover via minioService.buildFileUrl and null without a cover', async () => {
      const withCover = makePreacher({
        id: 'id-cover',
        name: 'С обложкой',
        coverId: COVER_ID,
        cover: makeCover({ fileName: 'preacher-photo.png' }),
      });
      const withoutCover = makePreacher({
        id: 'id-plain',
        name: 'Без обложки',
        cover: null,
      });
      makeQueryBuilder([[withCover, withoutCover], 2]);

      const result = await service.findAll();

      expect(result).toEqual({
        preachers: [
          {
            id: 'id-cover',
            name: 'С обложкой',
            avatar: 'https://files.test/files/preacher-photo.png',
          },
          { id: 'id-plain', name: 'Без обложки', avatar: null },
        ],
        count: 2,
      });
      expect(minioService.buildFileUrl).toHaveBeenCalledWith(
        'preacher-photo.png',
      );
    });

    it('wraps unexpected database errors into InternalServerErrorException without leaking details', async () => {
      const queryBuilder = makeQueryBuilder([[], 0]);
      queryBuilder.getManyAndCount.mockRejectedValue(
        new Error('pg connection refused: 10.0.0.5:5432'),
      );

      await expect(service.findAll()).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
      await expect(service.findAll()).rejects.toHaveProperty(
        'message',
        'Internal server error',
      );
    });
  });

  describe('findOne', () => {
    it('loads cover relation and returns { id, name, avatar } projection', async () => {
      preacherRepository.findOne.mockResolvedValue(
        makePreacher({
          coverId: COVER_ID,
          cover: makeCover({ fileName: 'face.jpg' }),
        }),
      );

      const result = await service.findOne(PREACHER_ID);

      expect(preacherRepository.findOne).toHaveBeenCalledWith({
        where: { id: PREACHER_ID },
        relations: { cover: true },
      });
      expect(result).toEqual({
        id: PREACHER_ID,
        name: 'Иван Иванов',
        avatar: 'https://files.test/files/face.jpg',
      });
    });

    it('returns avatar null when cover is not assigned', async () => {
      preacherRepository.findOne.mockResolvedValue(
        makePreacher({ cover: null, coverId: null }),
      );

      await expect(service.findOne(PREACHER_ID)).resolves.toEqual({
        id: PREACHER_ID,
        name: 'Иван Иванов',
        avatar: null,
      });
    });

    it('throws NotFoundException when preacher is missing', async () => {
      preacherRepository.findOne.mockResolvedValue(null);

      await expect(service.findOne(PREACHER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('findSermons', () => {
    const query = {
      take: 10,
      cursor: 'cursor-token',
      page: undefined,
      limit: undefined,
    };
    const response = {
      sermons: [],
      count: null,
      nextCursor: null,
    };

    it('checks the preacher exists and delegates the paginated sermon list to SermonService', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      sermonService.findAllByPreacher.mockResolvedValue(response);

      const result = await service.findSermons(PREACHER_ID, query);

      expect(preacherRepository.findOne).toHaveBeenCalledWith({
        where: { id: PREACHER_ID },
        relations: { cover: true },
      });
      expect(sermonService.findAllByPreacher).toHaveBeenCalledWith(
        PREACHER_ID,
        query,
      );
      expect(result).toBe(response);
    });

    it('throws NotFoundException and does not query sermons when the preacher is missing', async () => {
      preacherRepository.findOne.mockResolvedValue(null);

      await expect(
        service.findSermons(PREACHER_ID, query),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(sermonService.findAllByPreacher).not.toHaveBeenCalled();
    });

    it('wraps unexpected sermon lookup failures without leaking details', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      sermonService.findAllByPreacher.mockRejectedValue(
        new Error('pg connection refused: 10.0.0.5:5432'),
      );

      await expect(
        service.findSermons(PREACHER_ID, query),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe('create', () => {
    it('validates coverId with coversService.assertExists, saves and returns projection with avatar URL', async () => {
      const saved = makePreacher({ coverId: COVER_ID });
      preacherRepository.save.mockResolvedValue(saved);
      preacherRepository.findOne.mockResolvedValue(
        makePreacher({
          coverId: COVER_ID,
          cover: makeCover({ fileName: 'new-avatar.jpg' }),
        }),
      );

      const result = await service.create({
        name: 'Иван Иванов',
        coverId: COVER_ID,
      });

      expect(coversService.assertExists).toHaveBeenCalledWith(COVER_ID);
      expect(preacherRepository.create).toHaveBeenCalledWith({
        name: 'Иван Иванов',
        coverId: COVER_ID,
      });
      expect(preacherRepository.save).toHaveBeenCalledWith(saved);
      expect(result).toEqual({
        id: PREACHER_ID,
        name: 'Иван Иванов',
        avatar: 'https://files.test/files/new-avatar.jpg',
      });
    });

    it('creates without cover validation when coverId is omitted (stores null coverId)', async () => {
      const saved = makePreacher({ name: 'Без аватарки', coverId: null });
      preacherRepository.save.mockResolvedValue(saved);
      preacherRepository.findOne.mockResolvedValue(saved);

      const result = await service.create({ name: 'Без аватарки' });

      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(preacherRepository.create).toHaveBeenCalledWith({
        name: 'Без аватарки',
        coverId: null,
      });
      expect(result).toEqual({
        id: PREACHER_ID,
        name: 'Без аватарки',
        avatar: null,
      });
    });

    it('passes coverId null through to create without cover validation', async () => {
      const saved = makePreacher({ coverId: null });
      preacherRepository.save.mockResolvedValue(saved);
      preacherRepository.findOne.mockResolvedValue(saved);

      await service.create({ name: 'Иван', coverId: null });

      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(preacherRepository.create).toHaveBeenCalledWith({
        name: 'Иван',
        coverId: null,
      });
    });

    it('does not save when coverId references a non-existent cover', async () => {
      coversService.assertExists.mockRejectedValue(
        new NotFoundException(`Cover with id "${COVER_ID}" not found`),
      );

      await expect(
        service.create({ name: 'Иван', coverId: COVER_ID }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(preacherRepository.save).not.toHaveBeenCalled();
    });

    it('wraps unknown errors from covers validation', async () => {
      coversService.assertExists.mockRejectedValue(new Error('pg down'));

      await expect(
        service.create({ name: 'Иван', coverId: COVER_ID }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
    });
  });

  describe('update', () => {
    it('updates name only and leaves coverId untouched when coverId is undefined', async () => {
      const existing = makePreacher({
        name: 'Старое имя',
        coverId: COVER_ID,
        cover: undefined,
      });
      preacherRepository.findOne.mockResolvedValue(existing);
      preacherRepository.save.mockImplementation(async (entity) => entity);

      const result = await service.update(PREACHER_ID, { name: 'Новое имя' });

      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(preacherRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: PREACHER_ID,
          name: 'Новое имя',
          coverId: COVER_ID,
        }),
      );
      expect(result).toEqual({ status: 'success' });
    });

    it('leaves name and coverId untouched on an empty body', async () => {
      const existing = makePreacher({
        name: 'Прежнее имя',
        coverId: COVER_ID,
      });
      preacherRepository.findOne.mockResolvedValue(existing);
      preacherRepository.save.mockImplementation(async (entity) => entity);

      const result = await service.update(PREACHER_ID, {});

      expect(preacherRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Прежнее имя',
          coverId: COVER_ID,
        }),
      );
      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(result).toEqual({ status: 'success' });
    });

    it('clears avatar when coverId is explicitly null (no assertExists call)', async () => {
      const existing = makePreacher({
        coverId: COVER_ID,
        cover: undefined,
      });
      preacherRepository.findOne.mockResolvedValue(existing);
      preacherRepository.save.mockImplementation(async (entity) => entity);

      const result = await service.update(PREACHER_ID, { coverId: null });

      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(preacherRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({ coverId: null }),
      );
      expect(result).toEqual({ status: 'success' });
    });

    it('validates and assigns a new coverId', async () => {
      const newCoverId = '019b8000-0000-7000-8000-000000000099';
      const existing = makePreacher({
        coverId: COVER_ID,
        cover: undefined,
      });
      preacherRepository.findOne.mockResolvedValue(existing);
      preacherRepository.save.mockImplementation(async (entity) => entity);

      const result = await service.update(PREACHER_ID, {
        name: 'С аватаркой',
        coverId: newCoverId,
      });

      expect(coversService.assertExists).toHaveBeenCalledWith(newCoverId);
      expect(preacherRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'С аватаркой',
          coverId: newCoverId,
        }),
      );
      expect(result).toEqual({ status: 'success' });
    });

    it('throws NotFoundException and does not save when preacher is missing', async () => {
      preacherRepository.findOne.mockResolvedValue(null);

      await expect(
        service.update(PREACHER_ID, { name: 'Новое имя' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(preacherRepository.save).not.toHaveBeenCalled();
    });

    it('does not save when a new coverId does not exist', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      coversService.assertExists.mockRejectedValue(
        new NotFoundException(`Cover with id "${COVER_ID}" not found`),
      );

      await expect(
        service.update(PREACHER_ID, { coverId: COVER_ID }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(preacherRepository.save).not.toHaveBeenCalled();
    });

    it('wraps unexpected database errors', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      preacherRepository.save.mockRejectedValue(new Error('pg down'));

      await expect(
        service.update(PREACHER_ID, { name: 'Новое имя' }),
      ).rejects.toBeInstanceOf(InternalServerErrorException);
      expect(coversService.assertExists).not.toHaveBeenCalled();
    });
  });

  describe('remove', () => {
    it('recalculates affected playlists and deletes the preacher atomically in a SERIALIZABLE transaction', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      const deleteMock = jest.fn().mockResolvedValue({ affected: 1 });
      const manager = {
        query: jest
          .fn()
          .mockResolvedValue([{ playlistId: 'pl-1' }, { playlistId: 'pl-2' }]),
        getRepository: jest.fn().mockReturnValue({ delete: deleteMock }),
      };
      dataSource.transaction = jest
        .fn()
        .mockImplementation(async (_isolation, callback) => callback(manager));

      const result = await service.remove(PREACHER_ID);

      expect(result).toEqual({ status: 'success' });
      expect(dataSource.transaction).toHaveBeenCalledWith(
        'SERIALIZABLE',
        expect.any(Function),
      );
      expect(manager.query).toHaveBeenCalledTimes(1);
      const [sql, params] = manager.query.mock.calls[0];
      expect(sql).toContain('playlist_sermons_sermon');
      expect(sql).toContain('sermon_preacher');
      expect(params).toEqual([PREACHER_ID]);
      expect(manager.getRepository).toHaveBeenCalledWith(PreacherEntity);
      expect(deleteMock).toHaveBeenCalledWith(PREACHER_ID);
      expect(
        playlistAggregatesService.recalculatePlaylistAggregates,
      ).toHaveBeenCalledTimes(1);
      expect(
        playlistAggregatesService.recalculatePlaylistAggregates,
      ).toHaveBeenCalledWith(manager, ['pl-1', 'pl-2']);
      // FK ON DELETE CASCADE unlinks sermon_preacher and playlist_preacher in
      // PostgreSQL — the service must not delete the cover resource / its file.
      expect(coversService.remove).not.toHaveBeenCalled();
      expect(coversService.assertExists).not.toHaveBeenCalled();
      expect(minioService.removeObjectByName).not.toHaveBeenCalled();
    });

    it('deletes the preacher without recalculating when no playlist contains its sermons', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      const deleteMock = jest.fn().mockResolvedValue({ affected: 1 });
      const manager = {
        query: jest.fn().mockResolvedValue([]),
        getRepository: jest.fn().mockReturnValue({ delete: deleteMock }),
      };
      dataSource.transaction = jest
        .fn()
        .mockImplementation(async (_isolation, callback) => callback(manager));

      await expect(service.remove(PREACHER_ID)).resolves.toEqual({
        status: 'success',
      });

      expect(deleteMock).toHaveBeenCalledWith(PREACHER_ID);
      expect(
        playlistAggregatesService.recalculatePlaylistAggregates,
      ).not.toHaveBeenCalled();
    });

    it('throws NotFoundException, does not open a transaction and does not delete when preacher is missing', async () => {
      preacherRepository.findOne.mockResolvedValue(null);

      await expect(service.remove(PREACHER_ID)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(dataSource.transaction).not.toHaveBeenCalled();
      expect(preacherRepository.delete).not.toHaveBeenCalled();
    });

    it('wraps unexpected database errors without leaking details', async () => {
      preacherRepository.findOne.mockResolvedValue(makePreacher());
      const manager = {
        query: jest.fn().mockResolvedValue([]),
        getRepository: jest.fn().mockReturnValue({
          delete: jest.fn().mockRejectedValue(new Error('pg down')),
        }),
      };
      dataSource.transaction = jest
        .fn()
        .mockImplementation(async (_isolation, callback) => callback(manager));

      await expect(service.remove(PREACHER_ID)).rejects.toBeInstanceOf(
        InternalServerErrorException,
      );
    });
  });
});

// HttpException subclasses (e.g. from coversService.assertExists) must be
// rethrown unchanged, not wrapped into InternalServerErrorException.
describe('PreacherService HttpException passthrough', () => {
  it('rethrows HttpException unchanged', async () => {
    const coversService = {
      assertExists: jest
        .fn()
        .mockRejectedValue(new HttpException('cover gone', 410)),
      remove: jest.fn(),
    };
    const repository = {
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PreacherService,
        { provide: getRepositoryToken(PreacherEntity), useValue: repository },
        { provide: CoversService, useValue: coversService },
        { provide: SermonService, useValue: { findAllByPreacher: jest.fn() } },
        {
          provide: MinioService,
          useValue: { buildFileUrl: jest.fn(), removeObjectByName: jest.fn() },
        },
        { provide: getDataSourceToken(), useValue: { transaction: jest.fn() } },
        {
          provide: PlaylistAggregatesService,
          useValue: { recalculatePlaylistAggregates: jest.fn() },
        },
      ],
    }).compile();

    await expect(
      module.get<PreacherService>(PreacherService).create({
        name: 'Иван',
        coverId: COVER_ID,
      }),
    ).rejects.toThrow('cover gone');
  });
});
