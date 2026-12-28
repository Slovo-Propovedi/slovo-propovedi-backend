import { createZodDto } from 'nestjs-zod';
import { PreacherControllerUpdateResponse } from '../../generated';

// StatusPreacherResponseDto is used for both update + remove responses — both have the same shape
export class StatusPreacherResponseDto extends createZodDto(
  PreacherControllerUpdateResponse,
) {}
