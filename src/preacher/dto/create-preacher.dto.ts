import { createZodDto } from 'nestjs-zod';
import { PreacherControllerCreateBody } from '../../generated';

export class CreatePreacherDto extends createZodDto(
  PreacherControllerCreateBody,
) {}
