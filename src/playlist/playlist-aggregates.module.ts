import { Module } from '@nestjs/common';
import { PlaylistAggregatesService } from './playlist-aggregates.service';

/**
 * Leaf module: depends on nothing else in the application (it only receives
 * the caller's EntityManager), so both SermonModule and PlaylistModule can
 * import it without creating a dependency cycle.
 */
@Module({
  providers: [PlaylistAggregatesService],
  exports: [PlaylistAggregatesService],
})
export class PlaylistAggregatesModule {}
