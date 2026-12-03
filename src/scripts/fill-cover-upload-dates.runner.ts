import { FindManyOptions, FindOptionsWhere, IsNull, MoreThan } from 'typeorm';

/** Minimal cover row needed to stat its object and store the date. */
export interface CoverUploadDateRow {
  id: string;
  fileName: string;
  fileUploadedAt?: Date | null;
}

/** Repository contract (satisfied by TypeORM's `Repository`) — testable. */
export interface CoverUploadDateRepository {
  find(
    options: FindManyOptions<CoverUploadDateRow>,
  ): Promise<CoverUploadDateRow[]>;
  update(
    criteria: FindOptionsWhere<CoverUploadDateRow>,
    partial: { fileUploadedAt: Date },
  ): Promise<{ affected?: number | null }>;
}

/** Subset of `MinioService` used here. */
export interface UploadDateMinio {
  getObjectLastModified(fileName: string): Promise<Date>;
}

export interface FillUploadDatesSummary {
  processed: number;
  updated: number;
  failed: number;
}

export interface RunFillUploadDatesOptions {
  covers: CoverUploadDateRepository;
  minio: UploadDateMinio;
  apply: boolean;
  batchSize?: number;
  report?: (line: string) => void;
}

/**
 * Candidate predicate: covers whose upload date is not known yet. The keyset
 * cursor (`id > lastId`) keeps paging independent of mutation: apply mode
 * removes rows from the set as they are filled, so an offset would skip rows.
 */
const pendingUploadDateWhere = (
  afterId: string | null,
): FindOptionsWhere<CoverUploadDateRow> => ({
  fileUploadedAt: IsNull(),
  ...(afterId === null ? {} : { id: MoreThan(afterId) }),
});

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Fills `covers.file_uploaded_at` for rows where it is still NULL by stat-ing
 * the stored object. Dry-run by default (stats only, never writes); `apply`
 * persists the date. Idempotent: filled rows leave the candidate set, so a
 * second run is a no-op. A missing object is reported and left NULL so a later
 * run can retry it — the object may be restored.
 */
export const runFillUploadDates = async (
  options: RunFillUploadDatesOptions,
): Promise<FillUploadDatesSummary> => {
  const batchSize = options.batchSize ?? 50;
  if (batchSize < 1) {
    throw new Error(`batchSize must be positive, got ${batchSize}`);
  }

  const { apply, covers, minio, report = () => undefined } = options;
  const summary: FillUploadDatesSummary = {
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
      where: pendingUploadDateWhere(afterId),
    });
    if (rows.length === 0) {
      break;
    }

    for (const row of rows) {
      summary.processed += 1;
      let uploadDate: Date;
      try {
        uploadDate = await minio.getObjectLastModified(row.fileName);
      } catch (error) {
        summary.failed += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — ошибка: ${describeError(error)}`,
        );
        continue;
      }

      if (!apply) {
        summary.updated += 1;
        report(
          `[cover ${row.id}] ${row.fileName} — записать дату загрузки ${uploadDate.toISOString()}`,
        );
        continue;
      }

      const result = await covers.update(
        { id: row.id },
        { fileUploadedAt: uploadDate },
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
