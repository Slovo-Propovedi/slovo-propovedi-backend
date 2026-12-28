import {
  BadRequestException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { CreateSectionDto } from './dto/create-section.dto';
import { UpdateSectionDto } from './dto/update-section.dto';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { SectionEntity } from './entities/section.entity';
import { SectionPlaylistJoinEntity } from './entities/section-playlist-join.entity';
import { PlaylistEntity } from 'src/playlist/entities/playlist.entity';
import { DataSource, In, Repository } from 'typeorm';
import {
  AllSectionsResponse,
  NormalizedPlaylist,
  NormalizedSection,
} from './interfacies/interface';
import { PlaylistService } from 'src/playlist/playlist.service';
import { toInternalServerError } from 'src/shared/internal-error';
import { ReorderSectionsBody } from 'src/generated';
import { MinioService } from 'src/minio/minio.service';
import {
  CoverResponse,
  resolveArtwork,
  toNullableCoverResponse,
} from 'src/covers/cover.mapper';
import { distinctPreachers } from 'src/preacher/preacher.mapper';

// TypeORM 1.0 dropped the string-array form of `relations`; the object form
// below encodes the same nested relation graph. `cover` is a single-valued
// ManyToOne on every level that embeds a cover in the response.
const SECTION_RELATIONS = {
  playlistJoins: {
    playlist: {
      cover: true,
      preacherJoins: { preacher: { cover: true } },
      sectionJoins: { section: true },
      sermonJoins: {
        sermon: {
          cover: true,
          preacherJoins: { preacher: { cover: true } },
          playlistJoins: { playlist: true },
        },
      },
    },
  },
};

// DB-level ordering for every relation path the normalize functions expose.
// Sections by global position, then their playlist joins, then each nested
// playlist's preachers (name/id) and section/sermon joins — so no in-memory
// re-sorting is needed.
const SECTION_ORDER = {
  position: 'ASC',
  playlistJoins: {
    position: 'ASC',
    playlist: {
      preacherJoins: { preacher: { name: 'ASC', id: 'ASC' } },
      sectionJoins: { position: 'ASC' },
      sermonJoins: {
        position: 'ASC',
        sermon: { preacherJoins: { preacher: { name: 'ASC', id: 'ASC' } } },
      },
    },
  },
} as const;

@Injectable()
export class SectionService {
  private readonly logger = new Logger(SectionService.name);

  constructor(
    private playlistService: PlaylistService,
    private readonly minioService: MinioService,
    @InjectRepository(SectionEntity)
    private sectionRepository: Repository<SectionEntity>,
    @InjectDataSource()
    private dataSource: DataSource,
  ) {}

  async createSectionItem(
    createSectionDto: CreateSectionDto,
  ): Promise<NormalizedSection> {
    try {
      return await this.dataSource.transaction(
        'SERIALIZABLE',
        async (manager) => {
          const sectionRepository = manager.getRepository(SectionEntity);
          // SERIALIZABLE isolation prevents two concurrent creates from both
          // reading the same max position and inserting duplicate positions.
          const maxPosition = await sectionRepository.maximum('position');
          const section = sectionRepository.create({
            title: createSectionDto.title,
            description: createSectionDto.description,
            itemsSize: createSectionDto.itemsSize,
            itemsRows: createSectionDto.itemsRows,
            transform: createSectionDto.transform,
            isDescriptionTitleOnSlideLarge:
              createSectionDto.isDescriptionTitleOnSlideLarge,
            whereIsSlideTitleLocated: createSectionDto.whereIsSlideTitleLocated,
            borderRadius: createSectionDto.borderRadius,
            position: (maxPosition ?? -1) + 1,
            playlistJoins: [],
          });
          const saved = await sectionRepository.save(section);
          return this.normalizeSection(saved);
        },
      );
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'createSectionItem', error);
    }
  }

  async findByIds(ids: string[]): Promise<SectionEntity[]> {
    try {
      if (!ids.length) {
        throw new BadRequestException('ids in empty');
      }
      return await this.sectionRepository.find({ where: { id: In(ids) } });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findByIds section', error);
    }
  }

  async findAllSectionItems(): Promise<AllSectionsResponse> {
    try {
      const [result, count] = await this.sectionRepository.findAndCount({
        relations: SECTION_RELATIONS,
        order: SECTION_ORDER,
      });
      return {
        sections: result.map((sec) => this.normalizeSection(sec)),
        count: count,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findAllSectionItems', error);
    }
  }

  async findOneSectionItem(id: string): Promise<NormalizedSection | null> {
    try {
      const section = await this.sectionRepository.findOne({
        where: { id },
        relations: SECTION_RELATIONS,
        order: SECTION_ORDER,
      });
      if (!section) {
        return null;
      }
      return this.normalizeSection(section);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findOneSectionItem', error);
    }
  }

  async update(
    id: string,
    updateSectionDto: UpdateSectionDto,
  ): Promise<NormalizedSection> {
    try {
      const section = await this.sectionRepository.findOne({
        where: { id },
        relations: SECTION_RELATIONS,
        order: SECTION_ORDER,
      });

      if (!section) {
        throw new NotFoundException('Section not found');
      }

      if (updateSectionDto.title !== undefined) {
        section.title = updateSectionDto.title;
      }
      if (updateSectionDto.description !== undefined) {
        section.description = updateSectionDto.description;
      }
      if (updateSectionDto.itemsSize !== undefined) {
        section.itemsSize = updateSectionDto.itemsSize;
      }
      if (updateSectionDto.itemsRows !== undefined) {
        section.itemsRows = updateSectionDto.itemsRows;
      }
      if (updateSectionDto.transform !== undefined) {
        section.transform = updateSectionDto.transform;
      }
      if (updateSectionDto.isDescriptionTitleOnSlideLarge !== undefined) {
        section.isDescriptionTitleOnSlideLarge =
          updateSectionDto.isDescriptionTitleOnSlideLarge;
      }
      if (updateSectionDto.whereIsSlideTitleLocated !== undefined) {
        section.whereIsSlideTitleLocated =
          updateSectionDto.whereIsSlideTitleLocated;
      }
      if (updateSectionDto.borderRadius !== undefined) {
        section.borderRadius = updateSectionDto.borderRadius;
      }

      await this.sectionRepository.save(section);

      if (updateSectionDto.playlistsIds !== undefined) {
        await this.replaceSectionPlaylists(id, updateSectionDto.playlistsIds);
      }

      const reloaded = await this.sectionRepository.findOne({
        where: { id },
        relations: SECTION_RELATIONS,
        order: SECTION_ORDER,
      });
      if (!reloaded) {
        throw new NotFoundException('Section not found after update');
      }
      return this.normalizeSection(reloaded);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'update', error);
    }
  }

  async remove(id: string) {
    try {
      await this.sectionRepository.delete(id);
      return { status: 'success' };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'remove', error);
    }
  }

  async reorderSections(ids: string[]): Promise<{ status: string }> {
    // Local invariant: ids are interpolated into the CASE expression below, so
    // they are parsed here even though the HTTP DTO already enforces uuid().
    // The service must never trust its caller.
    const parsed = ReorderSectionsBody.safeParse({ ids });
    if (!parsed.success) {
      throw new BadRequestException('Section IDs must be valid UUIDs');
    }
    const validatedIds = parsed.data.ids;

    if (!validatedIds.length) {
      throw new BadRequestException('IDs array cannot be empty');
    }
    if (new Set(validatedIds).size !== validatedIds.length) {
      throw new BadRequestException('Duplicate IDs detected');
    }

    return this.dataSource.transaction(async (manager) => {
      const sectionRepository = manager.getRepository(SectionEntity);

      // The client must send the complete in-scope set; a partial list would
      // silently collide positions for the omitted sections.
      const total = await sectionRepository.count();
      if (validatedIds.length !== total) {
        throw new BadRequestException(
          `Reorder list must contain all ${total} items in scope, received ${validatedIds.length}`,
        );
      }

      const existing = await sectionRepository.find({
        where: { id: In(validatedIds) },
        select: { id: true },
      });
      if (existing.length !== validatedIds.length) {
        throw new NotFoundException('Some sections do not exist');
      }

      // A single CASE UPDATE replaces the previous per-id loop (N queries).
      // IDs are UUIDs (parsed above), so interpolating them into the CASE
      // expression is injection-safe.
      const positionCase = validatedIds
        .map((id, index) => `WHEN '${id}' THEN ${index}`)
        .join(' ');
      await sectionRepository
        .createQueryBuilder()
        .update(SectionEntity)
        .set({ position: () => `CASE id ${positionCase} END` })
        .where('id IN (:...ids)', { ids: validatedIds })
        .execute();

      return { status: 'success' };
    });
  }

  async reorderPlaylistsInSection(
    sectionId: string,
    playlistIds: string[],
  ): Promise<{ status: string }> {
    if (!playlistIds.length) {
      throw new BadRequestException('Playlist IDs array cannot be empty');
    }
    if (new Set(playlistIds).size !== playlistIds.length) {
      throw new BadRequestException('Duplicate playlist IDs detected');
    }

    return this.dataSource.transaction(async (manager) => {
      const sectionRepository = manager.getRepository(SectionEntity);
      const section = await sectionRepository.findOne({
        where: { id: sectionId },
        select: { id: true },
      });
      if (!section) {
        throw new NotFoundException(`Section with id "${sectionId}" not found`);
      }

      const joinRepository = manager.getRepository(SectionPlaylistJoinEntity);

      // The client must send the complete in-scope set; a partial list would
      // silently collide positions for the omitted playlists.
      const total = await joinRepository.count({ where: { sectionId } });
      if (playlistIds.length !== total) {
        throw new BadRequestException(
          `Reorder list must contain all ${total} items in scope, received ${playlistIds.length}`,
        );
      }

      const joins = await joinRepository.find({
        where: { sectionId, playlistId: In(playlistIds) },
      });
      if (joins.length !== playlistIds.length) {
        throw new NotFoundException('Some playlists are not in the section');
      }

      const joinByPlaylistId = new Map(
        joins.map((join) => [join.playlistId, join]),
      );
      // A single CASE UPDATE replaces the previous per-id loop (N queries).
      // Join ids are UUIDs generated by the DB, so interpolation is safe.
      const positionCase = playlistIds
        .map((playlistId, index) => {
          const join = joinByPlaylistId.get(playlistId);
          if (!join) {
            throw new NotFoundException(
              `Playlist with id "${playlistId}" is not in the section`,
            );
          }
          return `WHEN '${join.id}' THEN ${index}`;
        })
        .join(' ');
      await joinRepository
        .createQueryBuilder()
        .update(SectionPlaylistJoinEntity)
        .set({ position: () => `CASE id ${positionCase} END` })
        .where('id IN (:...ids)', { ids: joins.map((join) => join.id) })
        .execute();

      return { status: 'success' };
    });
  }

  private async replaceSectionPlaylists(
    sectionId: string,
    playlistIds: string[],
  ): Promise<void> {
    if (playlistIds.length > 0) {
      const playlists = await this.playlistService.findByIds(playlistIds);
      if (playlists.length !== playlistIds.length) {
        throw new NotFoundException('Some playlists not found');
      }
    }

    // Delete + insert run in one transaction so a failed insert cannot leave
    // the section with zero playlists.
    await this.dataSource.transaction(async (manager) => {
      const joinRepository = manager.getRepository(SectionPlaylistJoinEntity);
      await joinRepository.delete({ sectionId });

      if (playlistIds.length === 0) {
        return;
      }

      const joinRows = playlistIds.map((playlistId, index) =>
        joinRepository.create({
          sectionId,
          playlistId,
          position: index,
        }),
      );
      await joinRepository.save(joinRows);
    });
  }

  private normalizeSection(sec: SectionEntity): NormalizedSection {
    const playlistJoins = sec.playlistJoins ?? [];
    return {
      id: sec.id,
      title: sec.title,
      description: sec.description,
      position: sec.position,
      itemsSize: sec.itemsSize,
      itemsRows: sec.itemsRows,
      transform: sec.transform,
      isDescriptionTitleOnSlideLarge: sec.isDescriptionTitleOnSlideLarge,
      whereIsSlideTitleLocated: sec.whereIsSlideTitleLocated,
      borderRadius: sec.borderRadius,
      playlists: playlistJoins.map((join) =>
        this.normalizeSectionPlaylist(join),
      ),
    };
  }

  private normalizeSectionPlaylist(
    join: SectionPlaylistJoinEntity,
  ): NormalizedPlaylist {
    const playlist = join.playlist;
    const sectionJoins = playlist.sectionJoins ?? [];
    const sermonJoins = playlist.sermonJoins ?? [];
    const cover = this.toCover(playlist.cover);
    return {
      id: playlist.id,
      title: playlist.title,
      description: playlist.description,
      artwork: resolveArtwork(playlist.artwork, cover),
      cover,
      durationSeconds: playlist.durationSeconds ?? null,
      preachers: distinctPreachers(playlist.preacherJoins, (fileName) =>
        this.minioService.buildFileUrl(fileName),
      ),
      position: join.position,
      sections: sectionJoins.map((sectionJoin) => ({
        id: sectionJoin.section.id,
        title: sectionJoin.section.title,
      })),
      sermons: sermonJoins.map((sermonJoin) => {
        const sermonCover = this.toCover(sermonJoin.sermon.cover);
        return {
          id: sermonJoin.sermon.id,
          title: sermonJoin.sermon.title,
          description: sermonJoin.sermon.description,
          textFileUrl: sermonJoin.sermon.textFileUrl,
          audioUrl: sermonJoin.sermon.audioUrl,
          youtubeUrl: sermonJoin.sermon.youtubeUrl,
          artist: sermonJoin.sermon.artist,
          artwork: resolveArtwork(sermonJoin.sermon.artwork, sermonCover),
          cover: sermonCover,
          book: sermonJoin.sermon.book,
          chapter: sermonJoin.sermon.chapter,
          verse: sermonJoin.sermon.verse,
          duration: sermonJoin.sermon.duration ?? null,
          preachers: distinctPreachers(
            sermonJoin.sermon.preacherJoins,
            (fileName) => this.minioService.buildFileUrl(fileName),
          ),
          position: sermonJoin.position,
          playlists: (sermonJoin.sermon.playlistJoins ?? []).map(
            (playlistJoin) => ({
              id: playlistJoin.playlist.id,
              title: playlistJoin.playlist.title,
            }),
          ),
        };
      }),
    };
  }

  private toCover(cover: PlaylistEntity['cover']): CoverResponse | null {
    return toNullableCoverResponse(cover, (fileName) =>
      this.minioService.buildFileUrl(fileName),
    );
  }
}
