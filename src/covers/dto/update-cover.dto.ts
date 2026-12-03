import { createZodDto } from 'nestjs-zod';
import { CoversControllerUpdateBody } from '../../generated';

export class UpdateCoverDto extends createZodDto(CoversControllerUpdateBody) {}
