import 'reflect-metadata';
import { Logger, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule, getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthModule } from '../auth/auth.module';
import { CoversModule } from '../covers/covers.module';
import { CoversService } from '../covers/covers.service';
import { CoverEntity } from '../covers/entities/cover.entity';
import { TypeOrmModule as RootTypeOrmModule } from '../db/typeorm.module';
import { MinioModule } from '../minio/minio.module';
import { MinioService } from '../minio/minio.service';
import { PlaylistEntity } from '../playlist/entities/playlist.entity';
import { SermonEntity } from '../sermon/entities/sermon.entity';
import { runBackfillCovers, BackfillSummary } from './backfill-covers.runner';
import { createBackfillSource } from './backfill-covers.source';
import {
  FillImageDimensionsSummary,
  runFillImageDimensions,
} from './fill-cover-image-dimensions.runner';
import {
  FillUploadDatesSummary,
  runFillUploadDates,
} from './fill-cover-upload-dates.runner';

const BATCH_SIZE = 50;

const USAGE = `
Бэкфилл обложек для существующих проповедей и плейлистов.

Перебирает строки, у которых artwork задан, а cover_id ещё NULL; извлекает имя
объекта из URL (только <uuid>.<ext> в bucket files), создаёт обложку через
тот же путь, что и POST /covers (цвета + blurhash 3x2), и связывает её.

По умолчанию выполняется DRY-RUN: печатает план и ничего не записывает.
Повторный запуск идемпотентен: связанные строки в выборку не попадают, обложки
переиспользуются по fileName.

Использование:
  npm run backfill-covers [флаги]
  node dist/scripts/backfill-covers.js [флаги]

Флаги:
  --apply              записать обложки и cover_id в БД (без флага — только план)
  --fill-upload-dates  вместо бэкфилла обложек заполнить file_uploaded_at
                       (дата загрузки файла в MinIO) у строк, где она NULL;
                       statObject каждого файла, идемпотентно, dry-run по умолчанию
  --fill-image-dimensions
                       вместо бэкфилла обложек заполнить image_width/image_height
                       (размеры ОРИГИНАЛЬНОГО изображения из его заголовка) у
                       строк, где ширина NULL; идемпотентно, dry-run по умолчанию
  -h, --help           показать эту справку
`;

interface CliArgs {
  apply: boolean;
  fillImageDimensions: boolean;
  fillUploadDates: boolean;
  help: boolean;
}

const parseArgs = (argv: string[]): CliArgs => {
  const args: CliArgs = {
    apply: false,
    fillImageDimensions: false,
    fillUploadDates: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--apply') {
      args.apply = true;
    } else if (arg === '--fill-upload-dates') {
      args.fillUploadDates = true;
    } else if (arg === '--fill-image-dimensions') {
      args.fillImageDimensions = true;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Неизвестный флаг: ${arg}`);
    } else {
      throw new Error(`Лишний аргумент: ${arg}`);
    }
  }
  return args;
};

const printSummary = (summary: BackfillSummary, apply: boolean): void => {
  console.log('');
  console.log(
    apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):',
  );
  console.log(`   обработано строк: ${summary.processed}`);
  console.log(
    `   обложек: создано ${summary.coversCreated}, переиспользовано ${summary.coversReused}`,
  );
  console.log(`   сущностей связано: ${summary.linked}`);
  console.log(
    `   пропущено: внешний artwork ${summary.skipped.externalArtwork}, ` +
      `не-изображения ${summary.skipped.nonImage}, cover_id уже занят ${summary.skipped.alreadyLinked}`,
  );
  console.log(
    `   ошибки: файл не найден ${summary.errors.missingFile}, ` +
      `не декодируется ${summary.errors.undecodable}, прочие ${summary.errors.other}`,
  );
  if (!apply) {
    console.log('');
    console.log('   Для записи повторите с --apply.');
  }
};

const printFillSummary = (
  summary: FillUploadDatesSummary,
  apply: boolean,
): void => {
  console.log('');
  console.log(
    apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):',
  );
  console.log(`   обработано обложек: ${summary.processed}`);
  console.log(
    `   дат загрузки: ${apply ? 'записано' : 'будет записано'} ${summary.updated}`,
  );
  console.log(`   ошибок: ${summary.failed}`);
  if (!apply) {
    console.log('');
    console.log('   Для записи повторите с --apply.');
  }
};

const printDimensionsSummary = (
  summary: FillImageDimensionsSummary,
  apply: boolean,
): void => {
  console.log('');
  console.log(
    apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):',
  );
  console.log(`   обработано обложек: ${summary.processed}`);
  console.log(
    `   размеров: ${apply ? 'записано' : 'будет записано'} ${summary.updated}`,
  );
  console.log(`   ошибок: ${summary.failed}`);
  if (!apply) {
    console.log('');
    console.log('   Для записи повторите с --apply.');
  }
};

/**
 * Standalone Nest context: config + the same TypeORM connection and covers
 * module the API boots with. No HTTP server, no controllers' routes — the
 * backfill calls `CoversService` directly, so cover creation is identical to
 * `POST /covers`.
 */
@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    RootTypeOrmModule,
    AuthModule,
    CoversModule,
    MinioModule,
    TypeOrmModule.forFeature([SermonEntity, PlaylistEntity, CoverEntity]),
  ],
})
class BackfillCoversModule {}

const bootstrap = async (): Promise<void> => {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(USAGE);
    return;
  }

  const app = await NestFactory.createApplicationContext(BackfillCoversModule, {
    logger: ['error', 'warn'],
  });

  try {
    console.log(`📄 Режим: ${args.apply ? 'APPLY' : 'DRY-RUN'}`);

    if (args.fillUploadDates) {
      const coverRepository = app.get<Repository<CoverEntity>>(
        getRepositoryToken(CoverEntity),
      );
      const minioService = app.get(MinioService);
      const summary = await runFillUploadDates({
        apply: args.apply,
        covers: coverRepository,
        minio: minioService,
        report: (line) => console.log(`   ${line}`),
      });
      printFillSummary(summary, args.apply);
      return;
    }

    if (args.fillImageDimensions) {
      const coverRepository = app.get<Repository<CoverEntity>>(
        getRepositoryToken(CoverEntity),
      );
      const minioService = app.get(MinioService);
      const summary = await runFillImageDimensions({
        apply: args.apply,
        covers: coverRepository,
        minio: minioService,
        report: (line) => console.log(`   ${line}`),
      });
      printDimensionsSummary(summary, args.apply);
      return;
    }

    const covers = app.get(CoversService);
    const sermonRepository = app.get<Repository<SermonEntity>>(
      getRepositoryToken(SermonEntity),
    );
    const playlistRepository = app.get<Repository<PlaylistEntity>>(
      getRepositoryToken(PlaylistEntity),
    );

    const summary = await runBackfillCovers({
      apply: args.apply,
      covers,
      report: (line) => console.log(`   ${line}`),
      sources: [
        createBackfillSource('sermon', sermonRepository, BATCH_SIZE),
        createBackfillSource('playlist', playlistRepository, BATCH_SIZE),
      ],
    });

    printSummary(summary, args.apply);
  } finally {
    await app.close();
  }
};

bootstrap().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  Logger.error(`Backfill covers failed: ${message}`, 'backfill-covers');
  process.exit(1);
});
