import { createZodDto } from 'nestjs-zod';
import { CoversControllerRecalculateBody } from '../../generated';

export class RecalculateCoverDto extends createZodDto(
  CoversControllerRecalculateBody,
) {}
