import { Module } from '@nestjs/common';
import { PlaylistService } from './playlist.service';
import { PlaylistController } from './playlist.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlaylistEntity } from './entities/playlist.entity';
import { PlaylistSermonJoinEntity } from './entities/playlist-sermon-join.entity';
import { SectionEntity } from 'src/section/entities/section.entity';
import { SectionPlaylistJoinEntity } from 'src/section/entities/section-playlist-join.entity';
import { SermonModule } from 'src/sermon/sermon.module';
import { UsersModule } from 'src/users/users.module';
import { CoversModule } from 'src/covers/covers.module';
import { MinioModule } from 'src/minio/minio.module';
import { PlaylistAggregatesModule } from './playlist-aggregates.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PlaylistEntity,
      SectionEntity,
      SectionPlaylistJoinEntity,
      PlaylistSermonJoinEntity,
    ]),
    SermonModule,
    // AuthGuard re-checks the live user (role/token_version) on every request.
    UsersModule,
    // Cover validation + cover URL building for responses.
    CoversModule,
    MinioModule,
    // Stored playlist aggregate recalculation (leaf module, no cycles).
    PlaylistAggregatesModule,
  ],
  controllers: [PlaylistController],
  providers: [PlaylistService],
  exports: [PlaylistService],
})
export class PlaylistModule {}
