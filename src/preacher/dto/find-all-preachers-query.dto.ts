import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import {
  PreacherControllerFindAllQueryParams,
  preacherControllerFindAllQuerySearchMax,
} from '../../generated';

// `search` is normalized at the boundary: trim whitespace, reject empty.
// The generated schema already bounds it to 1..200; trimming keeps the filter
// faithful to what the caller typed.
const FindAllPreachersQuerySchema = PreacherControllerFindAllQueryParams.extend(
  {
    search: z
      .string()
      .trim()
      .min(1)
      .max(preacherControllerFindAllQuerySearchMax)
      .optional(),
  },
);

export class FindAllPreachersQueryDto extends createZodDto(
  FindAllPreachersQuerySchema,
) {}
