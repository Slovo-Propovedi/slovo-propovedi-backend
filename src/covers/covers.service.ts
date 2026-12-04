import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { MinioService } from 'src/minio/minio.service';
import {
  coversControllerFindAllQueryLimitDefault,
  coversControllerFindAllQueryLimitMax,
  coversControllerFindAllQueryLimitMin,
  coversControllerFindAllQueryOffsetDefault,
  coversControllerFindAllQueryOffsetMin,
  coversControllerFindAllQuerySortByDefault,
} from 'src/generated';
import { toInternalServerError } from 'src/shared/internal-error';
import { Repository } from 'typeorm';
import {
  analyzeCoverImage,
  BlurhashComponents,
  CoverImageAnalysis,
  DEFAULT_BLURHASH_COMPONENTS,
} from './cover-analysis';
import { readCoverImageDimensions } from './cover-image-dimensions';
import {
  CoverResponse,
  CoversListResponse,
  toCoverResponse,
} from './cover.mapper';
import { CoverEntity } from './entities/cover.entity';

export interface CreateCoverResult {
  cover: CoverResponse;
  created: boolean;
}

/** Escapes LIKE metacharacters so a search term is matched literally. */
const escapeLikePattern = (value: string): string =>
  value.replace(/[!%_]/g, (character) => `!${character}`);

/** Cover list sort keys; the default matches the contract default. */
export type CoverSortBy = 'name' | 'uploadedAt' | 'id';

/** Sort direction; when omitted the per-key default below applies. */
type CoverSortOrder = 'asc' | 'desc';

type CoverOrderByClause = [
  order: string,
  direction: 'ASC' | 'DESC',
  nulls?: 'NULLS FIRST' | 'NULLS LAST',
];

/** Contract defaults used when `order` is absent. */
const DEFAULT_COVER_SORT_DIRECTION: Record<CoverSortBy, CoverSortOrder> = {
  name: 'asc',
  uploadedAt: 'desc',
  id: 'desc',
};

const toSqlDirection = (order: CoverSortOrder): 'ASC' | 'DESC' =>
  order === 'asc' ? 'ASC' : 'DESC';

/** Original image dimensions as stored; NULL is retried by the backfill. */
interface StoredImageDimensions {
  imageHeight: number | null;
  imageWidth: number | null;
}

const UNKNOWN_IMAGE_DIMENSIONS: StoredImageDimensions = {
  imageHeight: null,
  imageWidth: null,
};

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * ORDER BY expressions per contract:
 * - `name` — case-insensitive `COALESCE(label, file_name)`;
 * - `uploadedAt` — upload date, unknown dates last in both directions;
 * - `id` — uuid (uuidv7 is time-ordered).
 * `order` overrides the per-key default direction. Every sortable key except
 * `id` ends with an `id` tiebreaker in the SAME direction as the primary key,
 * so offset pagination stays deterministic and never duplicates or skips rows.
 */
const buildCoverSortOrders = (
  sortBy: CoverSortBy,
  order?: CoverSortOrder,
): CoverOrderByClause[] => {
  const direction = toSqlDirection(
    order ?? DEFAULT_COVER_SORT_DIRECTION[sortBy],
  );

  switch (sortBy) {
    case 'name':
      return [
        ['LOWER(COALESCE(cover.label, cover.file_name))', direction],
        ['cover.id', direction],
      ];
    case 'id':
      return [['cover.id', direction]];
    case 'uploadedAt':
    default:
      return [
        ['cover.file_uploaded_at', direction, 'NULLS LAST'],
        ['cover.id', direction],
      ];
  }
};

@Injectable()
export class CoversService {
  private readonly logger = new Logger(CoversService.name);

  constructor(
    @InjectRepository(CoverEntity)
    private readonly coversRepository: Repository<CoverEntity>,
    private readonly minioService: MinioService,
  ) {}

  /**
   * Creates a cover (idempotent by fileName) and persists the computed colours
   * and blurhash immediately. A repeated POST for the same image returns the
   * existing row instead of duplicating it — clients reuse covers freely.
   */
  async create(dto: {
    fileName: string;
    label?: string;
    blurhashComponents?: BlurhashComponents;
  }): Promise<CreateCoverResult> {
    try {
      const existing = await this.coversRepository.findOne({
        where: { fileName: dto.fileName },
      });
      if (existing) {
        return { cover: this.toResponse(existing), created: false };
      }

      const analysis = await this.analyze(dto.fileName, dto.blurhashComponents);
      const imageDimensions = await this.readOriginalDimensions(dto.fileName);
      const fileUploadedAt = await this.minioService.getObjectLastModified(
        dto.fileName,
      );
      const cover = this.coversRepository.create({
        fileName: dto.fileName,
        label: dto.label ?? null,
        fileUploadedAt,
        ...analysis,
        ...imageDimensions,
      });

      try {
        const saved = await this.coversRepository.save(cover);
        return { cover: this.toResponse(saved), created: true };
      } catch (error) {
        // Two concurrent creates can both miss the SELECT; the unique index on
        // file_name decides. The loser returns the winner's row.
        const winner = await this.coversRepository.findOne({
          where: { fileName: dto.fileName },
        });
        if (winner) {
          return { cover: this.toResponse(winner), created: false };
        }
        throw error;
      }
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'createCover', error);
    }
  }

  // `null` is a valid "not found" for callers that map it to 404 themselves.
  async findOne(id: string): Promise<CoverResponse | null> {
    try {
      const cover = await this.coversRepository.findOne({ where: { id } });
      return cover ? this.toResponse(cover) : null;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findOneCover', error);
    }
  }

  /** A page of covers (newest contract: `{ items, total, limit, offset }`). */
  async findAll(params: {
    query?: string;
    limit?: number;
    offset?: number;
    sortBy?: CoverSortBy;
    order?: CoverSortOrder;
  }): Promise<CoversListResponse> {
    try {
      const limit = Math.min(
        Math.max(
          params.limit ?? coversControllerFindAllQueryLimitDefault,
          coversControllerFindAllQueryLimitMin,
        ),
        coversControllerFindAllQueryLimitMax,
      );
      const offset = Math.max(
        params.offset ?? coversControllerFindAllQueryOffsetDefault,
        coversControllerFindAllQueryOffsetMin,
      );
      const term = params.query?.trim();

      const queryBuilder = this.coversRepository.createQueryBuilder('cover');
      if (term) {
        // Case-insensitive partial match over the searchable fields. The term
        // is escaped first, so `%`/`_` typed by the user are literal.
        queryBuilder.where(
          "(cover.label ILIKE :pattern ESCAPE '!' OR cover.file_name ILIKE :pattern ESCAPE '!')",
          { pattern: `%${escapeLikePattern(term)}%` },
        );
      }
      const [primaryOrder, ...tiebreakers] = buildCoverSortOrders(
        params.sortBy ?? coversControllerFindAllQuerySortByDefault,
        params.order,
      );
      queryBuilder.orderBy(...primaryOrder);
      for (const [order, direction, nulls] of tiebreakers) {
        if (nulls) {
          queryBuilder.addOrderBy(order, direction, nulls);
        } else {
          queryBuilder.addOrderBy(order, direction);
        }
      }
      // Offset pagination must walk a stable order, otherwise pages can
      // duplicate or skip rows when the planner returns a different order.
      queryBuilder.skip(offset).take(limit);

      const [covers, total] = await queryBuilder.getManyAndCount();

      return {
        items: covers.map((cover) => this.toResponse(cover)),
        total,
        limit,
        offset,
      };
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findAllCovers', error);
    }
  }

  // Same "not found" contract as findOne; `file_name` is UNIQUE.
  async findByFileName(fileName: string): Promise<CoverResponse | null> {
    try {
      const cover = await this.coversRepository.findOne({
        where: { fileName },
      });
      return cover ? this.toResponse(cover) : null;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'findByFileNameCover', error);
    }
  }

  /**
   * Recomputes every value WITHOUT persisting anything. The client shows the
   * result and saves the colours and BlurHash it accepts through PATCH.
   */
  async recalculate(
    id: string,
    components?: BlurhashComponents,
  ): Promise<CoverResponse> {
    try {
      const cover = await this.getEntity(id);
      const analysis = await this.analyze(cover.fileName, components);
      return this.toResponse({ ...cover, ...analysis });
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'recalculateCover', error);
    }
  }

  /**
   * Persists provided values. A `fileName` swaps the image: the server
   * recomputes colours + blurhash from the new file, then applies explicitly
   * provided values on top. Absent keys and explicit nulls keep their old
   * meaning (`null` still clears a colour).
   */
  async update(
    id: string,
    dto: {
      fileName?: string;
      label?: string | null;
      primaryColor?: string | null;
      bottomColor?: string | null;
      blurhash?: string;
    },
  ): Promise<CoverResponse> {
    try {
      const cover = await this.getEntity(id);
      if (dto.fileName !== undefined) {
        await this.assertFileIsFree(id, dto.fileName);
        const analysis = await this.analyze(dto.fileName);
        const imageDimensions = await this.readOriginalDimensions(dto.fileName);
        cover.fileName = dto.fileName;
        cover.primaryColor = analysis.primaryColor;
        cover.bottomColor = analysis.bottomColor;
        cover.blurhash = analysis.blurhash;
        cover.imageWidth = imageDimensions.imageWidth;
        cover.imageHeight = imageDimensions.imageHeight;
        // The upload date belongs to the image, so swapping the image must
        // refresh it; otherwise sorting by upload date would keep the old file's
        // date.
        cover.fileUploadedAt = await this.minioService.getObjectLastModified(
          dto.fileName,
        );
      }
      if (dto.label !== undefined) {
        cover.label = dto.label;
      }
      if (dto.primaryColor !== undefined) {
        cover.primaryColor = dto.primaryColor;
      }
      if (dto.bottomColor !== undefined) {
        cover.bottomColor = dto.bottomColor;
      }
      if (dto.blurhash !== undefined) {
        cover.blurhash = dto.blurhash;
      }
      const saved = await this.coversRepository.save(cover);
      return this.toResponse(saved);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      throw toInternalServerError(this.logger, 'updateCover', error);
    }
  }

  /** One file has exactly one cover (UNIQUE `file_name`); swapping to a file
   * that already has another cover is a conflict, not a 500. */
  private async assertFileIsFree(
    coverId: string,
    fileName: string,
  ): Promise<void> {
    const existing = await this.coversRepository.findOne({
      where: { fileName },
    });
    if (existing && existing.id !== coverId) {
      throw new ConflictException(
        `Cover for file "${fileName}" already exists`,
      );
    }
  }

  /** Fails fast when a sermon/playlist references a non-existent cover. */
  async assertExists(id: string): Promise<void> {
    const cover = await this.coversRepository.findOne({
      select: { id: true },
      where: { id },
    });
    if (!cover) {
      throw new NotFoundException(`Cover with id "${id}" not found`);
    }
  }

  private async getEntity(id: string): Promise<CoverEntity> {
    const cover = await this.coversRepository.findOne({ where: { id } });
    if (!cover) {
      throw new NotFoundException(`Cover with id "${id}" not found`);
    }
    return cover;
  }

  private async analyze(
    fileName: string,
    components?: BlurhashComponents,
  ): Promise<CoverImageAnalysis> {
    if (!MinioService.isImageFile(fileName)) {
      throw new BadRequestException(
        `"${fileName}" is not an image — covers can only be built from stored images`,
      );
    }

    let image: Buffer;
    try {
      image = await this.minioService.readThumbnailOrOriginal(fileName);
    } catch {
      throw new NotFoundException(
        `Cover image "${fileName}" not found in storage`,
      );
    }

    try {
      return await analyzeCoverImage(
        image,
        components ?? DEFAULT_BLURHASH_COMPONENTS,
      );
    } catch {
      throw new BadRequestException(
        `Cover image "${fileName}" could not be decoded`,
      );
    }
  }

  private toResponse(cover: CoverEntity): CoverResponse {
    return toCoverResponse(cover, (fileName) =>
      this.minioService.buildFileUrl(fileName),
    );
  }

  /**
   * Original image dimensions drive the client placeholder aspect. The header
   * read is separate from the colour analysis (which may use the preview); an
   * unreadable original leaves the columns NULL for the backfill instead of
   * failing an otherwise valid cover.
   */
  private async readOriginalDimensions(
    fileName: string,
  ): Promise<StoredImageDimensions> {
    try {
      const original = await this.minioService.readOriginal(fileName);
      return (
        (await readCoverImageDimensions(original)) ?? UNKNOWN_IMAGE_DIMENSIONS
      );
    } catch (error) {
      this.logger.warn(
        `Original dimensions of "${fileName}" are unknown: ${describeError(error)}`,
      );
      return UNKNOWN_IMAGE_DIMENSIONS;
    }
  }
}
