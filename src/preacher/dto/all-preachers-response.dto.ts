import { createZodDto } from 'nestjs-zod';
import { PreacherControllerFindAllResponse } from '../../generated';

export class AllPreachersResponseDto extends createZodDto(
  PreacherControllerFindAllResponse,
) {}
