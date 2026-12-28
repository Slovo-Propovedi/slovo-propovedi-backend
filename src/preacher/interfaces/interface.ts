import { z } from 'zod';
import {
  PreacherControllerCreateResponse,
  PreacherControllerFindAllResponse,
  PreacherControllerFindSermonsResponse,
} from '../../generated';

export type NormalizedPreacherResponse = z.infer<
  typeof PreacherControllerCreateResponse
>;

export type PreacherSermonsResponse = z.infer<
  typeof PreacherControllerFindSermonsResponse
>;

export class AllPreachersResponse {
  preachers: z.infer<typeof PreacherControllerFindAllResponse>['preachers'];
  count: number;
}

export class StatusPreacherResponse {
  status: string;
}
