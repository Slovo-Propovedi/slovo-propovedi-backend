import { createZodDto } from 'nestjs-zod';
import { PreacherControllerCreateResponse } from '../../generated';

// PreacherResponseDto is used for both create + findOne responses — both return the same shape
export class PreacherResponseDto extends createZodDto(
  PreacherControllerCreateResponse,
) {}
