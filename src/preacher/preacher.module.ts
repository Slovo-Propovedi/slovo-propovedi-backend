import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PreacherController } from './preacher.controller';
import { PreacherService } from './preacher.service';
import { PreacherEntity } from './entities/preacher.entity';
import { SermonPreacherJoinEntity } from './entities/sermon-preacher-join.entity';
import { PlaylistPreacherJoinEntity } from './entities/playlist-preacher-join.entity';
import { MinioModule } from 'src/minio/minio.module';
import { CoversModule } from 'src/covers/covers.module';
import { UsersModule } from 'src/users/users.module';
import { SermonModule } from 'src/sermon/sermon.module';
import { PlaylistAggregatesModule } from 'src/playlist/playlist-aggregates.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PreacherEntity,
      SermonPreacherJoinEntity,
      PlaylistPreacherJoinEntity,
    ]),
    MinioModule,
    // Cover validation (coverId must reference an existing cover).
    CoversModule,
    // AuthGuard re-checks the live user (role/token_version) on every request.
    UsersModule,
    // Preacher sermons endpoint delegates pagination to SermonService.
    SermonModule,
    // Stored playlist aggregate recalculation on preacher removal.
    PlaylistAggregatesModule,
  ],
  controllers: [PreacherController],
  providers: [PreacherService],
  exports: [PreacherService],
})
export class PreacherModule {}
