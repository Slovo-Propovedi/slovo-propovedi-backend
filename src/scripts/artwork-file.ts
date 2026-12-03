import { MinioService } from '../minio/minio.service';
import { STORED_FILE_NAME_PATTERN } from '../shared/media';

/**
 * What a stored `artwork` string is from the cover backfill's point of view:
 * either a stored image object that can become a cover, or a skip with the
 * reason. Parsing happens once, at the boundary — the runner works only with
 * trusted `fileName` values afterwards.
 */
export type ArtworkFile =
  | { kind: 'image'; fileName: string }
  | {
      kind: 'skip';
      reason: 'external-artwork' | 'non-image';
      fileName?: string;
    };

/**
 * Classifies an `artwork` URL without guessing.
 *
 * Only a URL whose path points into OUR `files` bucket at a stored object name
 * (`<uuid>.<jpeg|jpg|png|webp|mp3|m4a|pdf|fb2>`) is accepted. Everything else
 * — external hosts, legacy hand-written names — is skipped as
 * `external-artwork`. Stored non-image objects are skipped as `non-image`:
 * covers are built from images only, mirroring `POST /covers` returning 400
 * for a non-image fileName.
 */
export const classifyArtwork = (artwork: string): ArtworkFile => {
  let fileName: string;
  try {
    fileName = MinioService.extractFileNameFromUrl(artwork);
  } catch {
    return { kind: 'skip', reason: 'external-artwork' };
  }

  if (!STORED_FILE_NAME_PATTERN.test(fileName)) {
    return { kind: 'skip', fileName, reason: 'external-artwork' };
  }

  if (!MinioService.isImageFile(fileName)) {
    return { kind: 'skip', fileName, reason: 'non-image' };
  }

  return { fileName, kind: 'image' };
};
