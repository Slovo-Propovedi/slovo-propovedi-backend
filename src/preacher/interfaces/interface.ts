import { z } from 'zod';
import {
  PreacherControllerCreateResponse,
  PreacherControllerFindAllResponse,
} from '../../generated';

export type NormalizedPreacherResponse = z.infer<
  typeof PreacherControllerCreateResponse
>;

export class AllPreachersResponse {
  preachers: z.infer<typeof PreacherControllerFindAllResponse>['preachers'];
  count: number;
}

export class StatusPreacherResponse {
  status: string;
}
