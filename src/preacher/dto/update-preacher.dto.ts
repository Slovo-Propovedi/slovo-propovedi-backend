import { createZodDto } from 'nestjs-zod';
import { PreacherControllerUpdateBody } from '../../generated';

export class UpdatePreacherDto extends createZodDto(
  PreacherControllerUpdateBody,
) {}
