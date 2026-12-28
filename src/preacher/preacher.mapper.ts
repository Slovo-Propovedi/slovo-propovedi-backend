import { z } from 'zod';
import { PreacherControllerCreateResponse } from 'src/generated';
import { toNullableCoverResponse } from 'src/covers/cover.mapper';
import { PreacherEntity } from './entities/preacher.entity';

/**
 * The preacher shape every response embeds (the generated strict schema is the
 * single source of truth). `avatar` is a projection of the cover URL built at
 * response time, so a `MINIO_PUBLIC_URI` change never requires a data update.
 */
export type PreacherResponse = z.infer<typeof PreacherControllerCreateResponse>;

/** Builds the public URL of a stored object (`${MINIO_PUBLIC_URI}/files/<name>`). */
export type PreacherUrlBuilder = (fileName: string) => string;

/** Minimal join shape shared by sermon_preacher and playlist_preacher rows. */
export interface PreacherJoin {
  preacher?: PreacherEntity | null;
}

export const toPreacherResponse = (
  preacher: PreacherEntity,
  buildFileUrl: PreacherUrlBuilder,
): PreacherResponse => ({
  id: preacher.id,
  name: preacher.name,
  avatar:
    toNullableCoverResponse(preacher.cover, buildFileUrl)?.fileUrl ?? null,
});

const compareByNameThenId = (a: PreacherEntity, b: PreacherEntity): number => {
  if (a.name !== b.name) {
    return a.name < b.name ? -1 : 1;
  }
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return 0;
};

/**
 * Deduplicates preacher joins by preacher id and returns projections sorted
 * deterministically by name ASC, then id ASC (the join tables have no
 * position, so the order is derived from the preacher itself).
 */
export const distinctPreachers = (
  preacherJoins: ReadonlyArray<PreacherJoin> | undefined,
  buildFileUrl: PreacherUrlBuilder,
): PreacherResponse[] => {
  const uniqueById = new Map<string, PreacherEntity>();
  for (const join of preacherJoins ?? []) {
    const preacher = join.preacher;
    if (!preacher) {
      throw new Error('Preacher join has no preacher relation loaded');
    }
    if (!uniqueById.has(preacher.id)) {
      uniqueById.set(preacher.id, preacher);
    }
  }
  return [...uniqueById.values()]
    .sort(compareByNameThenId)
    .map((preacher) => toPreacherResponse(preacher, buildFileUrl));
};
