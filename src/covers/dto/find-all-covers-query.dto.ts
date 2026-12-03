import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  CoversControllerFindAllQueryParams,
  coversControllerFindAllQueryQueryMax,
} from '../../generated';

// `query` is trimmed at the boundary; an empty value means "no filter" and the
// service returns the full list. `limit`/`offset` defaults and bounds come from
// the generated contract schema.
const FindAllCoversQuerySchema = CoversControllerFindAllQueryParams.extend({
  query: z.string().trim().max(coversControllerFindAllQueryQueryMax).optional(),
});

export class FindAllCoversQueryDto extends createZodDto(
  FindAllCoversQuerySchema,
) {}
