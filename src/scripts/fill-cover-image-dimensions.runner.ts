import { FindManyOptions, FindOptionsWhere, IsNull, MoreThan } from 'typeorm';
import {
  CoverImageDimensions,
  readCoverImageDimensions,
} from '../covers/cover-image-dimensions';

/** Minimal cover row needed to read its original image header. */
export interface CoverImageDimensionsRow {
  id: string;
  fileName: string;
  imageWidth?: number | null;
}

/** Repository contract (satisfied by TypeORM's `Repository`) — testable. */
export interface CoverImageDimensionsRepository {
  find(
    options: FindManyOptions<CoverImageDimensionsRow>,
  ): Promise<CoverImageDimensionsRow[]>;
  update(
    criteria: FindOptionsWhere<CoverImageDimensionsRow>,
    partial: { imageHeight: number; imageWidth: number },
  ): Promise<{ affected?: number | null }>;
}

/** Subset of `MinioService` used here. */
export interface DimensionsMinio {
  readOriginal(fileName: string): Promise<Buffer>;
}

export interface FillImageDimensionsSummary {
  processed: number;
  updated: number;
  failed: number;
}

export interface RunFillImageDimensionsOptions {
  covers: CoverImageDimensionsRepository;
  minio: DimensionsMinio;
  apply: boolean;
  batchSize?: number;
  report?: (line: string) => void;
}

/**
 * Candidate predicate: covers whose original dimensions are not known yet. The
 * keyset cursor (`id > lastId`) keeps paging independent of mutation: apply
 * mode removes rows from the set as they are filled, so an offset would skip
 * rows.
 */
const pendingImageDimensionsWhere = (
  afterId: string | null,
): FindOptionsWhere<CoverImageDimensionsRow> => ({
  imageWidth: IsNull(),
  ...(afterId === null ? {} : { id: MoreThan(afterId) }),
});

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Fills `covers.image_width` / `covers.image_height` for rows where they are
 * still NULL by reading the ORIGINAL object's header (never the 640px preview —
 * the contract promises original pixels). Dry-run by default; `apply` persists.
 * Idempotent: filled rows leave the candidate set. A missing or unreadable
 * object is reported and left NULL so a later run can retry it.
 */
export const runFillImageDimensions = async (
  options: RunFillImageDimensionsOptions,
): Promise<FillImageDimensionsSummary> => {
  const batchSize = options.batchSize ?? 50;
  if (batchSize < 1) {
    throw new Error(`batchSize must be positive, got ${batchSize}`);
  }

  const { apply, covers, minio, report = () => undefined } = options;
  const summary: FillImageDimensionsSummary = {
    processed: 0,
    updated: 0,
    failed: 0,
  };

  let afterId: string | null = null;
  for (;;) {
    const rows = await covers.find({
      order: { id: 'ASC' },
      select: { fileName: true, id: true },
      take: batchSize,
      where: pendingImageDimensionsWhere(afterId),
    });
    if (rows.length === 0) {
      break;
    }

    for (const row of rows) {
      summary.processed += 1;
      let dimensions: CoverImageDimensions | null;
      try {
        const image = await minio.readOriginal(row.fileName);
        dimensions = await readCoverImageDimensions(image);
      } catch (error) {
        summary.failed += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — ошибка: ${describeError(error)}`,
        );
        continue;
      }

      if (!dimensions) {
        summary.failed += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — размеры не определены, остаётся NULL`,
        );
        continue;
      }

      if (!apply) {
        summary.updated += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — записать размеры ${dimensions.imageWidth}×${dimensions.imageHeight}`,
        );
        continue;
      }

      const result = await covers.update(
        { id: row.id },
        {
          imageHeight: dimensions.imageHeight,
          imageWidth: dimensions.imageWidth,
        },
      );
      if ((result.affected ?? 0) > 0) {
        summary.updated += 1;
      } else {
        summary.failed += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — пропуск: строка изменилась`,
        );
      }
    }

    afterId = rows[rows.length - 1].id;
    if (rows.length < batchSize) {
      break;
    }
  }

  return summary;
};
