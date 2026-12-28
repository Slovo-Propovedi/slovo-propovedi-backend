import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { SectionService } from './section.service';
import { SectionEntity } from './entities/section.entity';
import { SectionPlaylistJoinEntity } from './entities/section-playlist-join.entity';
import { PlaylistService } from 'src/playlist/playlist.service';
import { MinioService } from 'src/minio/minio.service';
import { SectionControllerFindAllResponse } from 'src/generated';

describe('SectionService', () => {
  let service: SectionService;
  let dataSource: { transaction: jest.Mock };
  let sectionRepository: { findAndCount: jest.Mock };

  beforeEach(async () => {
    dataSource = { transaction: jest.fn() };
    sectionRepository = { findAndCount: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SectionService,
        {
          provide: PlaylistService,
          useValue: {},
        },
        {
          provide: MinioService,
          useValue: {
            buildFileUrl: (fileName: string) =>
              `https://files.test/files/${fileName}`,
          },
        },
        {
          provide: getRepositoryToken(SectionEntity),
          useValue: sectionRepository,
        },
        {
          provide: getRepositoryToken(SectionPlaylistJoinEntity),
          useValue: {},
        },
        {
          provide: getDataSourceToken(),
          useValue: dataSource,
        },
      ],
    }).compile();

    service = module.get<SectionService>(SectionService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('findAllSectionItems projections', () => {
    it('projects playlist durationSeconds/preachers and nested sermon preachers through the strict schema', async () => {
      const preacher = {
        id: '00000000-0000-4000-8000-000000000002',
        name: 'Иоанн',
        cover: null,
        createdAt: new Date('2026-10-17T06:00:00.000Z'),
      };
      const sermon = {
        id: 'sermon-1',
        title: 'Проповедь',
        description: '',
        textFileUrl: null,
        audioUrl: null,
        youtubeUrl: null,
        artist: 'Автор',
        artwork: 'artwork-1',
        cover: null,
        book: null,
        chapter: null,
        verse: null,
        duration: null,
        createdAt: new Date('2026-10-23T12:00:00.000Z'),
        playlistJoins: [],
        preacherJoins: [
          { sermonId: 'sermon-1', preacherId: preacher.id, preacher },
        ],
      };
      const playlist = {
        id: 'playlist-1',
        title: 'Плейлист',
        description: '',
        artwork: 'artwork-p',
        cover: null,
        durationSeconds: 5400,
        createdAt: new Date('2026-10-20T09:00:00.000Z'),
        sectionJoins: [],
        sermonJoins: [
          {
            id: 'psj-1',
            playlistId: 'playlist-1',
            sermonId: 'sermon-1',
            position: 0,
            sermon,
          },
        ],
        preacherJoins: [
          { playlistId: 'playlist-1', preacherId: preacher.id, preacher },
        ],
      };
      sectionRepository.findAndCount.mockResolvedValue([
        [
          {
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
            playlistJoins: [
              {
                id: 'spj-1',
                sectionId: 'section-1',
                playlistId: 'playlist-1',
                position: 0,
                playlist,
              },
            ],
          },
        ],
        1,
      ]);

      const result = await service.findAllSectionItems();
      const parsed = SectionControllerFindAllResponse.parse(result);

      expect(parsed.sections[0].playlists[0].durationSeconds).toBe(5400);
      expect(parsed.sections[0].playlists[0].preachers).toEqual([
        { id: preacher.id, name: 'Иоанн', avatar: null },
      ]);
      expect(parsed.sections[0].playlists[0].sermons[0].preachers).toEqual([
        { id: preacher.id, name: 'Иоанн', avatar: null },
      ]);
    });
  });

  describe('reorderSections', () => {
    it('rejects a non-uuid id before touching the database', async () => {
      await expect(
        service.reorderSections(['not-a-uuid']),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(dataSource.transaction).not.toHaveBeenCalled();
    });
  });
});
