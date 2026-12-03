import { BadRequestException, NotFoundException } from '@nestjs/common';
import { classifyArtwork } from './artwork-file';

export interface ArtworkRow {
  id: string;
  artwork: string;
}

/** One table to backfill: pages through artwork rows and links a cover. */
export interface BackfillSource {
  kind: 'sermon' | 'playlist';
  fetchBatch(afterId: string | null): Promise<ArtworkRow[]>;
  /** Returns false when the row already got a cover (its update matched 0 rows). */
  linkCover(id: string, coverId: string): Promise<boolean>;
}

/** Subset of `CoversService` used here; the real service satisfies it. */
export interface BackfillCoverService {
  create(input: {
    fileName: string;
  }): Promise<{ cover: { id: string }; created: boolean }>;
  findByFileName(fileName: string): Promise<{ id: string } | null>;
}

export interface BackfillSummary {
  processed: number;
  coversCreated: number;
  coversReused: number;
  linked: number;
  skipped: {
    externalArtwork: number;
    nonImage: number;
    alreadyLinked: number;
  };
  errors: {
    missingFile: number;
    undecodable: number;
    other: number;
  };
}

export interface RunBackfillOptions {
  sources: BackfillSource[];
  covers: BackfillCoverService;
  apply: boolean;
  batchSize?: number;
  report?: (line: string) => void;
}

/** Marker stored in the resolved map for a cover that does not exist yet. */
const DRY_RUN_COVER_ID = 'dry-run';

const emptySummary = (): BackfillSummary => ({
  coversCreated: 0,
  coversReused: 0,
  errors: { missingFile: 0, other: 0, undecodable: 0 },
  linked: 0,
  processed: 0,
  skipped: { alreadyLinked: 0, externalArtwork: 0, nonImage: 0 },
});

type CoverResolution = { id: string; created: boolean } | { error: string };

const describeError = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const recordCoverError = (
  summary: BackfillSummary,
  error: unknown,
): CoverResolution => {
  if (error instanceof NotFoundException) {
    summary.errors.missingFile += 1;
    return { error: 'файл не найден в хранилище' };
  }
  if (error instanceof BadRequestException) {
    summary.errors.undecodable += 1;
    return { error: 'изображение не декодируется' };
  }
  summary.errors.other += 1;
  return { error: describeError(error) };
};

/**
 * Resolves the cover for a stored image: creates it (idempotent by fileName) in
 * apply mode, or looks it up read-only in dry-run mode.
 */
const resolveCover = async (
  fileName: string,
  covers: BackfillCoverService,
  summary: BackfillSummary,
  apply: boolean,
): Promise<CoverResolution> => {
  try {
    if (apply) {
      const result = await covers.create({ fileName });
      return { created: result.created, id: result.cover.id };
    }
    const existing = await covers.findByFileName(fileName);
    return existing
      ? { created: false, id: existing.id }
      : { created: true, id: DRY_RUN_COVER_ID };
  } catch (error) {
    return recordCoverError(summary, error);
  }
};

const processBatch = async (
  source: BackfillSource,
  rows: ArtworkRow[],
  options: RunBackfillOptions,
  resolved: Map<string, string>,
  summary: BackfillSummary,
): Promise<void> => {
  const { apply, covers, report = () => undefined } = options;

  for (const row of rows) {
    summary.processed += 1;
    const label = `[${source.kind} ${row.id}]`;
    const artwork = classifyArtwork(row.artwork);

    if (artwork.kind === 'skip') {
      if (artwork.reason === 'external-artwork') {
        summary.skipped.externalArtwork += 1;
      } else {
        summary.skipped.nonImage += 1;
      }
      report(`${label} ${row.artwork} — пропуск: ${artwork.reason}`);
      continue;
    }

    let coverId = resolved.get(artwork.fileName);
    if (coverId === undefined) {
      const cover = await resolveCover(
        artwork.fileName,
        covers,
        summary,
        apply,
      );
      if ('error' in cover) {
        report(`${label} ${artwork.fileName} — ошибка: ${cover.error}`);
        continue;
      }
      coverId = cover.id;
      resolved.set(artwork.fileName, coverId);
      if (cover.created) {
        summary.coversCreated += 1;
      } else {
        summary.coversReused += 1;
      }
    }

    if (!apply) {
      summary.linked += 1;
      report(
        `${label} ${artwork.fileName} — создать/переиспользовать обложку и связать`,
      );
      continue;
    }

    const linked = await source.linkCover(row.id, coverId);
    if (linked) {
      summary.linked += 1;
    } else {
      summary.skipped.alreadyLinked += 1;
      report(`${label} ${artwork.fileName} — пропуск: cover_id уже занят`);
    }
  }
};

/**
 * Idempotent cover backfill over one or more artwork sources. Pages with a
 * keyset cursor (`id > lastId`) so memory stays bounded regardless of table
 * size, resolves covers through the covers service (the single creation path),
 * and links only rows whose `cover_id` is still NULL (enforced by the source's
 * update criteria). A second run is a no-op: linked rows leave the candidate
 * set and covers resolve idempotently by fileName.
 */
export const runBackfillCovers = async (
  options: RunBackfillOptions,
): Promise<BackfillSummary> => {
  const batchSize = options.batchSize ?? 50;
  if (batchSize < 1) {
    throw new Error(`batchSize must be positive, got ${batchSize}`);
  }

  const summary = emptySummary();
  const resolved = new Map<string, string>();

  for (const source of options.sources) {
    let afterId: string | null = null;
    for (;;) {
      const rows = await source.fetchBatch(afterId);
      if (rows.length === 0) {
        break;
      }
      await processBatch(source, rows, options, resolved, summary);
      afterId = rows[rows.length - 1].id;
      if (rows.length < batchSize) {
        break;
      }
    }
  }

  return summary;
};
