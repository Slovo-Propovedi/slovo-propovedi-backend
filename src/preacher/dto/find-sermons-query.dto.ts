import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  PreacherControllerFindSermonsQueryParams,
  preacherControllerFindSermonsQueryLimitMax,
  preacherControllerFindSermonsQueryPageMax,
  preacherControllerFindSermonsQueryTakeMax,
} from '../../generated';

// Mirrors the sermon find-all pagination boundary: query params arrive as
// strings, so `take`/`page`/`limit` are coerced to numbers; `cursor` is an
// opaque non-empty string decoded by the service (`{createdAt, id}` keyset
// cursor). Offset (`page`/`limit`) and keyset (`take`/`cursor`) modes are
// mutually exclusive — the service never sees an ambiguous combination.
const FindSermonsQuerySchema = PreacherControllerFindSermonsQueryParams.extend({
  take: z.coerce
    .number()
    .int()
    .min(1)
    .max(preacherControllerFindSermonsQueryTakeMax)
    .optional(),
  cursor: z.string().min(1).optional(),
  page: z.coerce
    .number()
    .int()
    .min(1)
    .max(preacherControllerFindSermonsQueryPageMax)
    .optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(preacherControllerFindSermonsQueryLimitMax)
    .optional(),
}).superRefine((query, ctx) => {
  if (
    (query.page !== undefined || query.limit !== undefined) &&
    (query.take !== undefined || query.cursor !== undefined)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['page'],
      message: 'page and limit are mutually exclusive with take and cursor',
    });
  }
});

export class FindSermonsQueryDto extends createZodDto(FindSermonsQuerySchema) {}
