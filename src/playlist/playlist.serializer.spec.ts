import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import {
  PlaylistControllerCreateResponse,
  PlaylistControllerFindAllResponse,
} from 'src/generated';
import { PlaylistService } from './playlist.service';
import { PlaylistAggregatesService } from './playlist-aggregates.service';
import { PlaylistEntity } from './entities/playlist.entity';
import { PlaylistSermonJoinEntity } from './entities/playlist-sermon-join.entity';
import { SectionEntity } from 'src/section/entities/section.entity';
import { SectionPlaylistJoinEntity } from 'src/section/entities/section-playlist-join.entity';
import { SermonService } from 'src/sermon/sermon.service';
import { CoversService } from 'src/covers/covers.service';
import { MinioService } from 'src/minio/minio.service';
import { PreacherEntity } from 'src/preacher/entities/preacher.entity';

// Serializer-level guard: drive the REAL service normalizer and parse through
// the GENERATED response schema. The service unit tests bypass
// ZodSerializerInterceptor, so a missing createdAt on the playlist or on any
// nested sermon would otherwise become a production 500.

const PLAYLIST_CREATED = new Date('2026-10-20T09:00:00.000Z');
const SERMON_CREATED = new Date('2026-10-23T12:34:56.789Z');
const NESTED_SERMON_CREATED = new Date('2026-10-19T08:00:00.000Z');

const preacher = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Иоанн',
  cover: null,
  createdAt: new Date('2026-10-17T06:00:00.000Z'),
} as PreacherEntity;

const section = {
  id: 'section-1',
  title: 'Секция',
  description: 'Описание секции',
  position: 0,
  itemsSize: 'small',
  itemsRows: null,
  transform: 'middle',
  isDescriptionTitleOnSlideLarge: false,
  whereIsSlideTitleLocated: 'under',
  borderRadius: false,
} as SectionEntity;

const playlistBrief = {
  id: 'playlist-1',
  title: 'Плейлист',
} as PlaylistEntity;

const sermonEntity = {
  id: 'sermon-1',
  title: 'Проповедь',
  description: '',
  textFileUrl: null,
  audioUrl: null,
  youtubeUrl: null,
  artist: 'Автор',
  artwork: 'artwork-1',
  book: null,
  chapter: null,
  verse: null,
  createdAt: SERMON_CREATED,
  playlistJoins: [{ playlist: playlistBrief }],
  preacherJoins: [
    {
      sermonId: 'sermon-1',
      preacherId: preacher.id,
      preacher,
    },
  ],
} as unknown as SermonEntity;

const nestedSermonEntity = {
  ...sermonEntity,
  id: 'sermon-2',
  title: 'Вложенная проповедь',
  createdAt: NESTED_SERMON_CREATED,
} as SermonEntity;

const hydratedPlaylist = {
  id: 'playlist-1',
  title: 'Плейлист',
  description: 'Описание плейлиста',
  artwork: 'artwork-p',
  durationSeconds: 1800,
  preacherJoins: [
    {
      playlistId: 'playlist-1',
      preacherId: preacher.id,
      preacher,
    },
  ],
  createdAt: PLAYLIST_CREATED,
  sectionJoins: [
    {
      id: 'spj-1',
      playlistId: 'playlist-1',
      sectionId: section.id,
      position: 0,
      section,
    },
  ],
  sermonJoins: [
    {
      id: 'psj-1',
      playlistId: 'playlist-1',
      sermonId: sermonEntity.id,
      position: 0,
      sermon: sermonEntity,
    },
    {
      id: 'psj-2',
      playlistId: 'playlist-1',
      sermonId: nestedSermonEntity.id,
      position: 1,
      sermon: nestedSermonEntity,
    },
  ],
} as unknown as PlaylistEntity;

describe('PlaylistService serializer compatibility (generated schemas)', () => {
  let service: PlaylistService;
  let playlistRepository: {
    findAndCount: jest.Mock;
    findOne: jest.Mock;
  };
  let dataSource: { transaction: jest.Mock };

  beforeEach(async () => {
    playlistRepository = {
      findAndCount: jest.fn(),
      findOne: jest.fn(),
    };
    dataSource = { transaction: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PlaylistService,
        { provide: SermonService, useValue: {} },
        { provide: CoversService, useValue: { assertExists: jest.fn() } },
        {
          provide: MinioService,
          useValue: {
            buildFileUrl: (fileName: string) =>
              `https://files.test/files/${fileName}`,
          },
        },
        {
          provide: getRepositoryToken(PlaylistEntity),
          useValue: playlistRepository,
        },
        { provide: getRepositoryToken(SectionEntity), useValue: {} },
        {
          provide: getRepositoryToken(SectionPlaylistJoinEntity),
          useValue: {},
        },
        {
          provide: getRepositoryToken(PlaylistSermonJoinEntity),
          useValue: {},
        },
        { provide: getDataSourceToken(), useValue: dataSource },
        {
          provide: PlaylistAggregatesService,
          useValue: { recalculatePlaylistAggregates: jest.fn() },
        },
      ],
    }).compile();

    service = module.get<PlaylistService>(PlaylistService);
  });

  it('GET /playlists response satisfies the generated strict schema, including nested createdAt', async () => {
    playlistRepository.findAndCount.mockResolvedValue([[hydratedPlaylist], 1]);

    const result = await service.findAll();
    const parsed = PlaylistControllerFindAllResponse.parse(result);

    expect(parsed.playlists[0].createdAt).toBe(PLAYLIST_CREATED.toISOString());
    expect(parsed.playlists[0].sections[0].title).toBe(section.title);
    expect(parsed.playlists[0].sermons).toHaveLength(2);
    expect(parsed.playlists[0].durationSeconds).toBe(1800);
    expect(parsed.playlists[0].preachers).toEqual([
      { id: preacher.id, name: 'Иоанн', avatar: null },
    ]);
    expect(parsed.playlists[0].sermons[0].preachers).toEqual([
      { id: preacher.id, name: 'Иоанн', avatar: null },
    ]);
  });

  it('POST /playlists response satisfies the generated strict schema, including nested createdAt', async () => {
    const saved = { ...hydratedPlaylist };
    const manager = {
      getRepository: jest.fn().mockImplementation((entity) => {
        if (entity === PlaylistEntity) {
          return {
            create: jest.fn().mockReturnValue(saved),
            save: jest.fn().mockResolvedValue(saved),
          };
        }
        if (entity === PlaylistSermonJoinEntity) {
          return { create: jest.fn(), save: jest.fn() };
        }
        throw new Error(`unexpected entity ${entity}`);
      }),
    };
    dataSource.transaction = jest
      .fn()
      .mockImplementation(async (_isolation, callback) => callback(manager));
    playlistRepository.findOne.mockResolvedValue(hydratedPlaylist);

    const result = await service.create({
      title: hydratedPlaylist.title,
      description: hydratedPlaylist.description,
      artwork: hydratedPlaylist.artwork,
    } as never);
    const parsed = PlaylistControllerCreateResponse.parse(result);

    expect(parsed.createdAt).toBe(PLAYLIST_CREATED.toISOString());
    expect(parsed.sections[0].title).toBe(section.title);
    expect(parsed.sermons).toHaveLength(2);
    expect(parsed.durationSeconds).toBe(1800);
    expect(parsed.preachers).toEqual([
      { id: preacher.id, name: 'Иоанн', avatar: null },
    ]);
    expect(parsed.sermons[1].preachers).toEqual([
      { id: preacher.id, name: 'Иоанн', avatar: null },
    ]);
  });
});
