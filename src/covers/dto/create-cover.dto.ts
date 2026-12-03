import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  CoversControllerCreateBody,
  coversControllerCreateBodyLabelMax,
} from '../../generated';
import { STORED_FILE_NAME_PATTERN } from '../../shared/media';

// `fileName` must be an object that was uploaded through POST /files: the
// generated contract types it as a free string, so the boundary tightens it to
// the stored-name shape (same rule as GET /files/:fileName) before the value
// can become a MinIO object key. `label` is trimmed so padding never reaches
// the search index; the length bound comes from the contract.
const CreateCoverSchema = CoversControllerCreateBody.extend({
  fileName: z
    .string()
    .max(255)
    .regex(STORED_FILE_NAME_PATTERN, 'Invalid stored file name'),
  label: z.string().trim().max(coversControllerCreateBodyLabelMax).optional(),
});

export class CreateCoverDto extends createZodDto(CreateCoverSchema) {}
