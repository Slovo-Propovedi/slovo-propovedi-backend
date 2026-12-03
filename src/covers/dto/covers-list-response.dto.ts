import { createZodDto } from 'nestjs-zod';
import { CoversControllerFindAllResponse } from '../../generated';

// `GET /covers` returns a page envelope (`items`, `total`, `limit`, `offset`)
// for infinite scroll — one DTO keeps the controller aligned with the contract.
export class CoversListResponseDto extends createZodDto(
  CoversControllerFindAllResponse,
) {}
