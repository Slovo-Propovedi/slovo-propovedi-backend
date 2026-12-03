import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MinioModule } from 'src/minio/minio.module';
import { UsersModule } from 'src/users/users.module';
import { CoversController } from './covers.controller';
import { CoversService } from './covers.service';
import { CoverEntity } from './entities/cover.entity';

@Module({
  imports: [TypeOrmModule.forFeature([CoverEntity]), MinioModule, UsersModule],
  controllers: [CoversController],
  providers: [CoversService],
  exports: [CoversService],
})
export class CoversModule {}
