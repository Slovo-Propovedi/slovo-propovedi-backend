import { createZodDto } from 'nestjs-zod';
import { CoversControllerCreateResponse } from '../../generated';

// Every covers endpoint returns the same shape — one DTO keeps them aligned.
export class CoverResponseDto extends createZodDto(
  CoversControllerCreateResponse,
) {}
