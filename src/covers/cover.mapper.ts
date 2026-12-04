import { z } from 'zod';
import {
  CoversControllerCreateResponse,
  CoversControllerFindAllResponse,
} from 'src/generated';
import { CoverEntity } from './entities/cover.entity';

/**
 * The cover shape every response embeds (the generated strict schema is the
 * single source of truth). `fileUrl` is derived from the MinIO object name at
 * response time, so a `MINIO_PUBLIC_URI` change never requires a data update.
 */
export type CoverResponse = z.infer<typeof CoversControllerCreateResponse>;

/** The paginated envelope returned by `GET /covers` (contract-owned shape). */
export type CoversListResponse = z.infer<
  typeof CoversControllerFindAllResponse
>;

/** Builds the public URL of a stored object (`${MINIO_PUBLIC_URI}/files/<name>`). */
export type CoverUrlBuilder = (fileName: string) => string;

export const toCoverResponse = (
  cover: CoverEntity,
  buildFileUrl: CoverUrlBuilder,
): CoverResponse => ({
  id: cover.id,
  fileName: cover.fileName,
  fileUrl: buildFileUrl(cover.fileName),
  label: cover.label,
  primaryColor: cover.primaryColor,
  bottomColor: cover.bottomColor,
  blurhash: cover.blurhash,
  fileUploadedAt: cover.fileUploadedAt?.toISOString() ?? null,
  imageWidth: cover.imageWidth ?? null,
  imageHeight: cover.imageHeight ?? null,
  createdAt: cover.createdAt.toISOString(),
});

/** Nested-cover mapper for optional relations (an absent relation is `null`). */
export const toNullableCoverResponse = (
  cover: CoverEntity | null | undefined,
  buildFileUrl: CoverUrlBuilder,
): CoverResponse | null =>
  cover ? toCoverResponse(cover, buildFileUrl) : null;

/**
 * Cover data wins over the legacy `artwork` string: when a cover is assigned,
 * clients see its object URL; otherwise the stored artwork column is used
 * unchanged (the column itself is never rewritten for compatibility).
 */
export const resolveArtwork = (
  storedArtwork: string,
  cover: CoverResponse | null,
): string => cover?.fileUrl ?? storedArtwork;
