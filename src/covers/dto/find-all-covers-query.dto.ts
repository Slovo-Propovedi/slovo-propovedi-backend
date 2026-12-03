import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  CoversControllerFindAllQueryParams,
  coversControllerFindAllQueryLimitDefault,
  coversControllerFindAllQueryLimitMax,
  coversControllerFindAllQueryLimitMin,
  coversControllerFindAllQueryOffsetDefault,
  coversControllerFindAllQueryOffsetMin,
  coversControllerFindAllQueryQueryMax,
} from '../../generated';

// `query` is trimmed at the boundary; an empty value means "no filter" and the
// service returns the full list. `limit`/`offset` arrive as strings over HTTP,
// so they are coerced to numbers; their defaults and bounds stay the single
// source of truth in the generated contract constants.
const FindAllCoversQuerySchema = CoversControllerFindAllQueryParams.extend({
  query: z.string().trim().max(coversControllerFindAllQueryQueryMax).optional(),
  limit: z.coerce
    .number()
    .int()
    .min(coversControllerFindAllQueryLimitMin)
    .max(coversControllerFindAllQueryLimitMax)
    .default(coversControllerFindAllQueryLimitDefault),
  offset: z.coerce
    .number()
    .int()
    .min(coversControllerFindAllQueryOffsetMin)
    .default(coversControllerFindAllQueryOffsetDefault),
});

export class FindAllCoversQueryDto extends createZodDto(
  FindAllCoversQuerySchema,
) {}
