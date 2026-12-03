import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  CoversControllerUpdateBody,
  coversControllerUpdateBodyLabelMax,
} from '../../generated';
import { STORED_FILE_NAME_PATTERN } from '../../shared/media';

/** Base83 alphabet used by BlurHash — an unreadable hash is rejected early. */
const BLURHASH_PATTERN = /^[0-9A-Za-z#$%*+,\-.:;=?@[\]^_{|}~]+$/;

// The contract bounds the length; the charset check rejects bytes the BlurHash
// decoder can never read, because the saved value is used by clients verbatim.
// `fileName` is tightened to a stored object name for the same reason as in
// CreateCoverDto: it becomes a MinIO object key. `label` is trimmed; `null`
// clears it (explicit `null` must stay distinguishable from an absent key).
const UpdateCoverSchema = CoversControllerUpdateBody.extend({
  blurhash: z
    .string()
    .min(6)
    .max(90)
    .regex(BLURHASH_PATTERN, 'Invalid BlurHash')
    .optional(),
  fileName: z
    .string()
    .max(255)
    .regex(STORED_FILE_NAME_PATTERN, 'Invalid stored file name')
    .optional(),
  label: z.string().trim().max(coversControllerUpdateBodyLabelMax).nullish(),
});

export class UpdateCoverDto extends createZodDto(UpdateCoverSchema) {}
