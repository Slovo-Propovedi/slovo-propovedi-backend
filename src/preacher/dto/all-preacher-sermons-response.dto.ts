import { createZodDto } from 'nestjs-zod';
import { PreacherControllerFindSermonsResponse } from '../../generated';

export class AllPreacherSermonsResponseDto extends createZodDto(
  PreacherControllerFindSermonsResponse,
) {}
