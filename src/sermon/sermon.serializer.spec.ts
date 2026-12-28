import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import {
  SermonControllerCreateResponse,
  SermonControllerFindAllResponse,
} from 'src/generated';
import { SermonService } from './sermon.service';
import { SermonEntity } from './entities/sermon.entity';
import { PlaylistEntity } from 'src/playlist/entities/playlist.entity';
import { PlaylistSermonJoinEntity } from 'src/playlist/entities/playlist-sermon-join.entity';
import { SectionEntity } from 'src/section/entities/section.entity';
import { SectionPlaylistJoinEntity } from 'src/section/entities/section-playlist-join.entity';
import { MinioService } from 'src/minio/minio.service';
import { CoversService } from 'src/covers/covers.service';
import { CoverEntity } from 'src/covers/entities/cover.entity';
import { PreacherEntity } from 'src/preacher/entities/preacher.entity';
import { PlaylistAggregatesService } from 'src/playlist/playlist-aggregates.service';

// These tests drive the REAL service normalizers and then parse the result
// through the GENERATED response schemas. Unit tests on the service specs
// bypass ZodSerializerInterceptor, so a normalizer that forgets createdAt
// (on the top level OR any nested $ref shape) would only surface as a 500 in
// production. Parsing here makes that omission fail the suite.

const SERMON_CREATED = new Date('2026-10-23T12:34:56.789Z');
const PLAYLIST_CREATED = new Date('2026-10-20T09:00:00.000Z');
const NESTED_SERMON_CREATED = new Date('2026-10-19T08:00:00.000Z');
const COVER_CREATED = new Date('2026-10-18T07:00:00.000Z');
const PREACHER_CREATED = new Date('2026-10-17T06:00:00.000Z');

const cover = {
  id: '00000000-0000-4000-8000-000000000001',
  fileName: 'cover.jpg',
  label: 'Пасха',
  primaryColor: '#111111',
  bottomColor: '#222222',
  blurhash: 'blurhash',
  createdAt: COVER_CREATED,
} as CoverEntity;

const preacher = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Иоанн',
  cover,
  createdAt: PREACHER_CREATED,
} as PreacherEntity;

const preacherWithoutCover = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'Антоний',
  cover: null,
  createdAt: PREACHER_CREATED,
} as PreacherEntity;

const section = {
  id: 'section-1',
  title: 'Секция',
  description: null,
  position: 0,
  itemsSize: 'small',
  itemsRows: null,
  transform: 'middle',
  isDescriptionTitleOnSlideLarge: false,
  whereIsSlideTitleLocated: 'under',
  borderRadius: false,
} as SectionEntity;

const nestedSermon = {
  id: 'sermon-2',
  title: 'Вложенная проповедь',
  description: '',
  textFileUrl: null,
  audioUrl: null,
  youtubeUrl: null,
  artist: 'Автор',
  artwork: 'artwork-2',
  cover,
  book: null,
  chapter: null,
  verse: null,
  createdAt: NESTED_SERMON_CREATED,
  preacherJoins: [
    {
      sermonId: 'sermon-2',
      preacherId: preacherWithoutCover.id,
      preacher: preacherWithoutCover,
    },
  ],
} as unknown as SermonEntity;

const pageSermon = {
  id: 'sermon-1',
  title: 'Проповедь',
  description: 'Описание',
  textFileUrl: null,
  audioUrl: 'https://minio.example.com/files/audio.mp3',
  youtubeUrl: null,
  artist: 'Автор',
  artwork: 'artwork-1',
  cover,
  book: null,
  chapter: null,
  verse: null,
  createdAt: SERMON_CREATED,
  preacherJoins: [
    {
      sermonId: 'sermon-1',
      preacherId: preacher.id,
      preacher,
    },
  ],
} as unknown as SermonEntity;

const playlist = {
  id: 'playlist-1',
  title: 'Плейлист',
  description: 'Описание плейлиста',
  artwork: 'artwork-p',
  cover,
  durationSeconds: 3600,
  preacherJoins: [
    {
      playlistId: 'playlist-1',
      preacherId: preacher.id,
      preacher,
    },
  ],
  createdAt: PLAYLIST_CREATED,
} as unknown as PlaylistEntity;

// The fully hydrated graph the deep-relation findOne returns for POST
// /sermons and GET /sermons/:id: sermon → playlist → sections + sermons.
const hydratedSermon = {
  ...pageSermon,
  playlistJoins: [
    {
      id: 'psj-1',
      playlistId: playlist.id,
      sermonId: pageSermon.id,
      position: 0,
      playlist: {
        ...playlist,
        sectionJoins: [
          {
            id: 'spj-1',
            playlistId: playlist.id,
            sectionId: section.id,
            position: 0,
            section,
          },
        ],
        sermonJoins: [
          {
            id: 'psj-1',
            playlistId: playlist.id,
            sermonId: pageSermon.id,
            position: 0,
            sermon: pageSermon,
          },
          {
            id: 'psj-2',
            playlistId: playlist.id,
            sermonId: nestedSermon.id,
            position: 1,
            sermon: nestedSermon,
          },
        ],
      },
    },
  ],
} as SermonEntity;

// Generic chainable QueryBuilder mock (mirrors the service spec).
function mockBuilder(overrides: Record<string, unknown> = {}) {
  const queryBuilder = {
    leftJoin: jest.fn(),
    leftJoinAndSelect: jest.fn(),
    select: jest.fn(),
    groupBy: jest.fn(),
    orderBy: jest.fn(),
    addOrderBy: jest.fn(),
    addSelect: jest.fn(),
    where: jest.fn(),
    andWhere: jest.fn(),
    setParameter: jest.fn(),
    skip: jest.fn(),
    take: jest.fn(),
    getMany: jest.fn(),
    getCount: jest.fn(),
    getRawMany: jest.fn(),
    getRawAndEntities: jest.fn(),
  };
  [
    'leftJoin',
    'leftJoinAndSelect',
    'select',
    'groupBy',
    'orderBy',
    'addOrderBy',
    'addSelect',
    'where',
    'andWhere',
    'setParameter',
    'skip',
    'take',
  ].forEach((method) => queryBuilder[method].mockReturnValue(queryBuilder));
  queryBuilder.getMany.mockResolvedValue(overrides.getMany ?? []);
  queryBuilder.getCount.mockResolvedValue(overrides.getCount ?? 0);
  queryBuilder.getRawMany.mockResolvedValue([]);
  queryBuilder.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });
  return queryBuilder;
}

describe('SermonService serializer compatibility (generated schemas)', () => {
  let service: SermonService;
  let sermonRepository: {
    createQueryBuilder: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    findOne: jest.Mock;
    find: jest.Mock;
  };
  let playlistRepository: { find: jest.Mock };
  let playlistSermonJoinRepository: { createQueryBuilder: jest.Mock };
  let sectionPlaylistJoinRepository: { createQueryBuilder: jest.Mock };
  let sectionRepository: { find: jest.Mock };
  let dataSource: { transaction: jest.Mock };

  beforeEach(async () => {
    sermonRepository = {
      createQueryBuilder: jest.fn(),
      create: jest.fn(),
      save: jest.fn(),
      findOne: jest.fn(),
      find: jest.fn(),
    };
    playlistRepository = { find: jest.fn() };
    playlistSermonJoinRepository = { createQueryBuilder: jest.fn() };
    sectionPlaylistJoinRepository = { createQueryBuilder: jest.fn() };
    sectionRepository = { find: jest.fn() };
    dataSource = {
      transaction: jest.fn(async (...args: unknown[]) => {
        const callback = args[args.length - 1] as (
          manager: unknown,
        ) => Promise<unknown>;
        return callback({
          getRepository: (entity: unknown) =>
            entity === SermonEntity
              ? sermonRepository
              : { find: jest.fn().mockResolvedValue([]) },
        });
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SermonService,
        {
          provide: getRepositoryToken(SermonEntity),
          useValue: sermonRepository,
        },
        {
          provide: getRepositoryToken(PlaylistEntity),
          useValue: playlistRepository,
        },
        {
          provide: getRepositoryToken(PlaylistSermonJoinEntity),
          useValue: playlistSermonJoinRepository,
        },
        {
          provide: getRepositoryToken(SectionEntity),
          useValue: sectionRepository,
        },
        {
          provide: getRepositoryToken(SectionPlaylistJoinEntity),
          useValue: sectionPlaylistJoinRepository,
        },
        {
          provide: MinioService,
          useValue: {
            buildFileUrl: (fileName: string) =>
              `https://files.test/files/${fileName}`,
            removeObjectByUrl: jest.fn(),
          },
        },
        { provide: CoversService, useValue: { assertExists: jest.fn() } },
        {
          provide: getRepositoryToken(PreacherEntity),
          useValue: { find: jest.fn().mockResolvedValue([]) },
        },
        {
          provide: PlaylistAggregatesService,
          useValue: { recalculatePlaylistAggregates: jest.fn() },
        },
        { provide: getDataSourceToken(), useValue: dataSource },
      ],
    }).compile();

    service = module.get<SermonService>(SermonService);
  });

  it('GET /sermons response satisfies the generated strict schema, including nested createdAt', async () => {
    const pageBuilder = mockBuilder({ getMany: [pageSermon], getCount: 1 });
    sermonRepository.createQueryBuilder.mockReturnValue(pageBuilder);

    const pageSermonJoin = {
      id: 'psj-1',
      playlistId: playlist.id,
      sermonId: pageSermon.id,
      position: 0,
    };
    const playlistSermonJoins = [
      pageSermonJoin,
      {
        id: 'psj-2',
        playlistId: playlist.id,
        sermonId: nestedSermon.id,
        position: 1,
      },
    ];
    const joinBuilder = (rows: unknown[]) => {
      const builder = mockBuilder();
      builder.getMany.mockResolvedValue(rows);
      return builder;
    };
    playlistSermonJoinRepository.createQueryBuilder
      .mockReturnValueOnce(joinBuilder([pageSermonJoin]))
      .mockReturnValueOnce(joinBuilder(playlistSermonJoins))
      .mockReturnValueOnce(joinBuilder(playlistSermonJoins));
    playlistRepository.find
      .mockResolvedValueOnce([playlist])
      .mockResolvedValueOnce([playlist]);
    sectionPlaylistJoinRepository.createQueryBuilder.mockReturnValue(
      joinBuilder([
        {
          id: 'spj-1',
          playlistId: playlist.id,
          sectionId: section.id,
          position: 0,
        },
      ]),
    );
    sectionRepository.find.mockResolvedValue([section]);
    sermonRepository.find
      .mockResolvedValueOnce([pageSermon, nestedSermon])
      .mockResolvedValueOnce([nestedSermon]);

    const result = await service.findAll();
    const parsed = SermonControllerFindAllResponse.parse(result);

    expect(parsed.sermons[0].createdAt).toBe(SERMON_CREATED.toISOString());
    expect(parsed.sermons[0].playlists[0].createdAt).toBe(
      PLAYLIST_CREATED.toISOString(),
    );
    expect(parsed.sermons[0].cover?.bottomColor).toBe('#222222');
    // The searchable label travels through nested cover responses too.
    expect(parsed.sermons[0].cover?.label).toBe('Пасха');
    // Cover takes precedence over the stored artwork string.
    expect(parsed.sermons[0].artwork).toBe(
      'https://files.test/files/cover.jpg',
    );
    expect(parsed.sermons[0].playlists[0].sections[0].title).toBe(
      section.title,
    );
    expect(parsed.sermons[0].preachers).toEqual([
      {
        id: preacher.id,
        name: preacher.name,
        avatar: 'https://files.test/files/cover.jpg',
      },
    ]);
    expect(parsed.sermons[0].playlists[0].durationSeconds).toBe(3600);
    expect(parsed.sermons[0].playlists[0].preachers).toEqual([
      {
        id: preacher.id,
        name: preacher.name,
        avatar: 'https://files.test/files/cover.jpg',
      },
    ]);
    expect(parsed.sermons[0].playlists[0].sermons[1].preachers).toEqual([
      { id: preacherWithoutCover.id, name: 'Антоний', avatar: null },
    ]);
  });

  it('POST /sermons response satisfies the generated strict schema, including nested createdAt', async () => {
    sermonRepository.create.mockReturnValue({ id: pageSermon.id });
    sermonRepository.save.mockResolvedValue({ id: pageSermon.id });
    sermonRepository.findOne.mockResolvedValue(hydratedSermon);

    const result = await service.create({
      title: pageSermon.title,
      description: pageSermon.description,
      artwork: pageSermon.artwork,
      artist: pageSermon.artist,
    } as never);
    const parsed = SermonControllerCreateResponse.parse(result);

    expect(parsed.createdAt).toBe(SERMON_CREATED.toISOString());
    expect(parsed.playlists[0].createdAt).toBe(PLAYLIST_CREATED.toISOString());
    expect(parsed.playlists[0].sections[0].title).toBe(section.title);
    expect(parsed.playlists[0].sermons).toHaveLength(2);
    // Nested cover is embedded on both the playlist and its sermons.
    expect(parsed.playlists[0].cover?.id).toBe(cover.id);
    expect(parsed.playlists[0].sermons[1].cover?.fileName).toBe(cover.fileName);
    expect(parsed.playlists[0].artwork).toBe(
      'https://files.test/files/cover.jpg',
    );
    expect(parsed.preachers[0].avatar).toBe(
      'https://files.test/files/cover.jpg',
    );
    expect(parsed.playlists[0].durationSeconds).toBe(3600);
    expect(parsed.playlists[0].preachers[0].id).toBe(preacher.id);
    expect(parsed.playlists[0].sermons[1].preachers[0].avatar).toBeNull();
  });
});
