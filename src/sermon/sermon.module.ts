import { Module } from '@nestjs/common';
import { SermonService } from './sermon.service';
import { SermonController } from './sermon.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SermonEntity } from './entities/sermon.entity';
import { PlaylistEntity } from 'src/playlist/entities/playlist.entity';
import { PlaylistSermonJoinEntity } from 'src/playlist/entities/playlist-sermon-join.entity';
import { SectionEntity } from 'src/section/entities/section.entity';
import { SectionPlaylistJoinEntity } from 'src/section/entities/section-playlist-join.entity';
import { MinioModule } from 'src/minio/minio.module';
import { UsersModule } from 'src/users/users.module';
import { CoversModule } from 'src/covers/covers.module';
import { PreacherEntity } from 'src/preacher/entities/preacher.entity';
import { PlaylistAggregatesModule } from 'src/playlist/playlist-aggregates.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SermonEntity,
      PlaylistEntity,
      PlaylistSermonJoinEntity,
      SectionEntity,
      SectionPlaylistJoinEntity,
      PreacherEntity,
    ]),
    MinioModule,
    // Cover validation (coverId must reference an existing cover).
    CoversModule,
    // AuthGuard re-checks the live user (role/token_version) on every request.
    UsersModule,
    // Stored playlist aggregate recalculation (leaf module, no cycles).
    PlaylistAggregatesModule,
  ],
  controllers: [SermonController],
  providers: [SermonService],
  exports: [SermonService],
})
export class SermonModule {}
