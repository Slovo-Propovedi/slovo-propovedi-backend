import {
  FindManyOptions,
  FindOptionsWhere,
  IsNull,
  MoreThan,
  Not,
} from 'typeorm';
import { ArtworkRow, BackfillSource } from './backfill-covers.runner';

/** Row shape shared by sermon and playlist: campaign data for the backfill. */
export interface CoverBackfillRow extends ArtworkRow {
  coverId?: string | null;
}

/**
 * Minimal repository contract (satisfied by TypeORM's `Repository`) so the
 * linking rule is testable without a database.
 */
export interface CoverBackfillRepository {
  find(options: FindManyOptions<CoverBackfillRow>): Promise<CoverBackfillRow[]>;
  update(
    criteria: FindOptionsWhere<CoverBackfillRow>,
    partial: { coverId: string },
  ): Promise<{ affected?: number | null }>;
}

/**
 * Candidate predicate: artwork is set and no cover is linked yet. The keyset
 * cursor makes paging independent of mutation — apply mode removes rows from
 * the result set via `cover_id`, so an offset would skip rows.
 */
const pendingArtworkWhere = (
  afterId: string | null,
): FindOptionsWhere<CoverBackfillRow> => ({
  artwork: Not(''),
  coverId: IsNull(),
  ...(afterId === null ? {} : { id: MoreThan(afterId) }),
});

/**
 * Builds one backfill source over a TypeORM repository. `linkCover` updates
 * only a still-NULL `cover_id` (the `IsNull()` in the criteria): an existing
 * reference is never overwritten, and a concurrent link makes the update match
 * zero rows (`false`) instead of clobbering it.
 */
export const createBackfillSource = (
  kind: BackfillSource['kind'],
  repository: CoverBackfillRepository,
  batchSize: number,
): BackfillSource => ({
  kind,
  fetchBatch: (afterId) =>
    repository.find({
      order: { id: 'ASC' },
      select: { artwork: true, id: true },
      take: batchSize,
      where: pendingArtworkWhere(afterId),
    }),
  linkCover: async (id, coverId) => {
    const result = await repository.update(
      { coverId: IsNull(), id },
      { coverId },
    );
    return (result.affected ?? 0) > 0;
  },
});
