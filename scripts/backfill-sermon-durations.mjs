#!/usr/bin/env node

/**
 * Backfills sermon.duration (seconds) from the MinIO audio object.
 *
 * Migration 020 adds a nullable `duration` column; existing rows stay NULL
 * until this script reads the audio file header with `music-metadata`. It is
 * DRY-RUN by default: it prints what it would change and only writes with
 * --apply. Idempotent by construction — only rows with a NULL duration and an
 * audio URL are processed, and the UPDATE re-checks `duration IS NULL`.
 *
 * Run `node scripts/backfill-sermon-durations.mjs --help` for the usage in Russian.
 */

import { parseStream } from 'music-metadata';
import { Client as PgClient } from 'pg';
import * as Minio from 'minio';

// Keep in sync with MinioService.BUCKET_NAME (src/minio/minio.service.ts).
const BUCKET_NAME = 'files';

// Stored file URLs look like `${MINIO_PUBLIC_URI}/files/<object>`. Only the
// path is inspected — the host is ignored — parsing mirrors MinioService
// (see minio.service.ts ~line 337).
const FILES_PATH_PREFIX = `/${BUCKET_NAME}/`;

const USAGE = `
Бэкфилл длительности аудиозаписей проповедей (sermon.duration, в секундах)
по заголовкам аудиофайлов в MinIO.

По умолчанию выполняется DRY-RUN: печатает план и ничего не записывает.

Использование:
  npm run backfill-sermon-durations [флаги]
  node --env-file-if-exists=.env scripts/backfill-sermon-durations.mjs [флаги]

Флаги:
  --apply              записать вычисленные длительности в БД (без флага — только план)
  -h, --help           показать эту справку

Обрабатываются только проповеди с заданным audio-url и duration IS NULL.
Длительность округляется до целых секунд.

Переменные окружения (как в src/db/typeorm.module.ts и
src/minio/minio.service.ts):
  POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB
  MINIO_ENDPOINT, MINIO_MAIN_PORT_IN, MINIO_ACCESS_KEY, MINIO_SECRET_KEY
`;

function parseArgs(argv) {
  const args = { apply: false };
  for (const arg of argv) {
    if (arg === '--apply') {
      args.apply = true;
    } else if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg.startsWith('-')) {
      throw new Error(`Неизвестный флаг: ${arg}`);
    } else {
      throw new Error(`Лишний аргумент: ${arg}`);
    }
  }
  return args;
}

function requireEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Переменная окружения ${name} не задана.`);
  }
  return value;
}

function createPgClient() {
  return new PgClient({
    host: requireEnv('POSTGRES_HOST'),
    port: Number(requireEnv('POSTGRES_PORT')),
    user: requireEnv('POSTGRES_USER'),
    password: requireEnv('POSTGRES_PASSWORD'),
    database: requireEnv('POSTGRES_DB'),
  });
}

function createMinioClient() {
  return new Minio.Client({
    endPoint: requireEnv('MINIO_ENDPOINT'),
    port: Number(requireEnv('MINIO_MAIN_PORT_IN')),
    useSSL: false,
    accessKey: requireEnv('MINIO_ACCESS_KEY'),
    secretKey: requireEnv('MINIO_SECRET_KEY'),
  });
}

// Returns the object key for a stored file URL, or null when the URL is empty,
// malformed, or points outside the bucket.
function objectKeyFromUrl(fileUrl) {
  if (!fileUrl) {
    return null;
  }
  try {
    const { pathname } = new URL(fileUrl);
    if (!pathname.startsWith(FILES_PATH_PREFIX)) {
      return null;
    }
    return pathname.slice(FILES_PATH_PREFIX.length);
  } catch {
    return null;
  }
}

// Reads the audio duration from a MinIO object stream and rounds it to whole
// seconds. The object key is passed as the file path so the parser can use the
// extension as a format hint.
async function readDurationSeconds(stream, objectKey) {
  const metadata = await parseStream(stream, { path: objectKey });
  const duration = metadata.format.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    return null;
  }
  return Math.round(duration);
}

async function backfillSermons(pgClient, minioClient, { apply, samples }) {
  const { rows } = await pgClient.query(
    'SELECT id, "audio-url" FROM sermon WHERE duration IS NULL AND "audio-url" IS NOT NULL ORDER BY id',
  );

  let filled = 0;
  let skipped = 0;
  for (const row of rows) {
    const audioUrl = row['audio-url'];
    const objectKey = objectKeyFromUrl(audioUrl);
    if (!objectKey) {
      skipped++;
      console.warn(`⚠️  Проповедь ${row.id}: audio-url вне bucket «${BUCKET_NAME}»`);
      continue;
    }

    const stream = await minioClient.getObject(BUCKET_NAME, objectKey);
    let duration;
    try {
      duration = await readDurationSeconds(stream, objectKey);
    } catch (error) {
      stream.destroy();
      skipped++;
      const message = error instanceof Error ? error.message : String(error);
      console.warn(`⚠️  Проповедь ${row.id}: не удалось прочитать ${objectKey}: ${message}`);
      continue;
    }

    if (duration === null) {
      skipped++;
      console.warn(`⚠️  Проповедь ${row.id}: длительность не найдена в ${objectKey}`);
      continue;
    }

    if (samples.length < 5) {
      samples.push({ id: row.id, duration });
    }
    if (apply) {
      await pgClient.query(
        'UPDATE sermon SET duration = $1 WHERE id = $2 AND duration IS NULL',
        [duration, row.id],
      );
    }
    filled++;
  }

  return { total: rows.length, filled, skipped };
}

const formatDuration = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${seconds} с (${minutes}:${String(rest).padStart(2, '0')})`;
};

function printSummary({ apply, sermons, samples }) {
  console.log('');
  console.log(apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):');
  console.log(
    `   проповеди: всего ${sermons.total}, заполнено ${sermons.filled}, пропущено ${sermons.skipped}`,
  );
  if (!apply && samples.length) {
    console.log('');
    console.log('   Примеры длительностей:');
    for (const sample of samples) {
      console.log(`      проповедь ${sample.id} → ${formatDuration(sample.duration)}`);
    }
  }
  if (!apply) {
    console.log('');
    console.log('   Для записи повторите с --apply.');
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.help) {
    console.log(USAGE);
    return;
  }

  const pgClient = createPgClient();
  const minioClient = createMinioClient();

  try {
    await pgClient.connect();
    console.log(`🐘 PostgreSQL: ${process.env.POSTGRES_DB}@${process.env.POSTGRES_HOST}`);
    console.log(`🪣 MinIO: ${process.env.MINIO_ENDPOINT} / bucket «${BUCKET_NAME}»`);
    console.log(`📄 Режим: ${args.apply ? 'APPLY' : 'DRY-RUN'}`);

    const samples = [];
    const sermons = await backfillSermons(pgClient, minioClient, {
      apply: args.apply,
      samples,
    });

    printSummary({ apply: args.apply, sermons, samples });
  } finally {
    await pgClient.end();
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
