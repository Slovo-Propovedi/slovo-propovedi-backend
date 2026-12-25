import { z } from 'zod';
import {
  SermonControllerCreateResponse,
  SermonControllerFindAllResponse,
  SermonControllerGetDistinctValuesResponse,
} from '../../generated';

export interface UpdateSermon {
  title?: string;
  description?: string;
  textFileUrl?: string;
  audioUrl?: string;
  youtubeUrl?: string;
  artist?: string;
  artwork?: string;
  coverId?: string | null;
  book?: string;
  chapter?: number | number[] | null;
  verse?: number | number[] | (number | number[])[] | null;
  duration?: number | null;
}

export type NormalizedSermonResponse = z.infer<
  typeof SermonControllerCreateResponse
>;

export type DistinctValuesResponse = z.infer<
  typeof SermonControllerGetDistinctValuesResponse
>;

export class AllSermonsResponse {
  sermons: z.infer<typeof SermonControllerFindAllResponse>['sermons'];
  count: number | null;
  nextCursor: string | null;
}

export class StatusSermonResponse {
  status: string;
}
