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

// Exponential backoff between MinIO retries, plus random jitter so parallel
// runs do not retry in lockstep. MinIO rate-limits bursts with HTTP 429 and
// the SDK gives up after its own single retry; these retries let the limiter
// drain instead of failing a row permanently.
const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000];
const RETRY_JITTER_MS = 250;

// Pause between rows so a long backfill does not hammer the MinIO rate limiter
// right after the previous object finished streaming. 884 rows × 250 ms adds
// under 4 minutes, negligible next to full-file duration scans.
const INTER_ROW_DELAY_MS = 250;

// Transport-level error codes that are safe to retry.
const RETRYABLE_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EPIPE',
  'ESOCKETTIMEDOUT',
  'ETIMEDOUT',
  'ERR_STREAM_PREMATURE_CLOSE',
]);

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

function sleep(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

// MinIO/S3 failures that may succeed on a later attempt: rate limiting (429),
// server errors (5xx) and transport failures. Everything else (missing object,
// access denied, malformed audio) is permanent and fails fast.
function isRetryableError(error) {
  if (!(error instanceof Error)) {
    return false;
  }
  const numericStatus = error.statusCode ?? error.status;
  if (typeof numericStatus === 'number') {
    return numericStatus === 429 || (numericStatus >= 500 && numericStatus <= 599);
  }
  if (typeof error.code === 'string' && RETRYABLE_ERROR_CODES.has(error.code)) {
    return true;
  }
  if (
    error.code === 'SlowDown' ||
    error.code === 'TooManyRequests' ||
    error.code === 'ServiceUnavailable'
  ) {
    return true;
  }
  // The MinIO SDK retries 429/5xx once internally, then throws a plain
  // Error('Request failed after N retries: Error: Retryable HTTP status: 429').
  return /Retryable HTTP status: (429|5\d\d)\b/.test(error.message);
}

// Runs `operation`; retries transient failures with exponential backoff.
// Permanent failures are rethrown immediately.
async function withRetry(operation, onRetry) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      const baseDelay = RETRY_DELAYS_MS[attempt];
      if (baseDelay === undefined || !isRetryableError(error)) {
        throw error;
      }
      const delay = baseDelay + Math.floor(Math.random() * RETRY_JITTER_MS);
      onRetry({ retry: attempt + 1, delay, error });
      await sleep(delay);
    }
  }
}

// Reads the audio duration from a MinIO object stream and rounds it to whole
// seconds. The object key is passed as the file path so the parser can use the
// extension as a format hint. `duration: true` makes the parser scan the whole
// stream when MP3 frames carry no Xing/VBR header: the stream has no known
// size, so otherwise music-metadata stops after a few frames and leaves
// `format.duration` undefined.
async function readDurationSeconds(stream, objectKey) {
  const metadata = await parseStream(stream, { path: objectKey }, { duration: true });
  const duration = metadata.format.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    return null;
  }
  return Math.round(duration);
}

// Downloads the object and reads its duration, retrying transient MinIO
// failures. Every attempt gets a fresh stream; the previous one is destroyed
// even when parsing fails.
async function readDurationWithRetry(minioClient, objectKey, sermonId) {
  return withRetry(
    async () => {
      const stream = await minioClient.getObject(BUCKET_NAME, objectKey);
      try {
        return await readDurationSeconds(stream, objectKey);
      } finally {
        stream.destroy();
      }
    },
    ({ retry, delay, error }) => {
      console.warn(
        `⏳ Проповедь ${sermonId}: повтор ${retry}/${RETRY_DELAYS_MS.length} через ${delay} мс (${errorMessage(error)})`,
      );
    },
  );
}

// Resolves one sermon row into a filled / skipped / failed outcome. A single
// failing row never aborts the run — the caller collects failures.
async function processSermonRow(pgClient, minioClient, row, apply) {
  const objectKey = objectKeyFromUrl(row['audio-url']);
  if (!objectKey) {
    return { status: 'skipped', reason: `audio-url вне bucket «${BUCKET_NAME}»` };
  }

  let duration;
  try {
    duration = await readDurationWithRetry(minioClient, objectKey, row.id);
  } catch (error) {
    return {
      status: 'failed',
      reason: `не удалось прочитать ${objectKey}: ${errorMessage(error)}`,
    };
  }

  if (duration === null) {
    return { status: 'skipped', reason: `длительность не найдена в ${objectKey}` };
  }

  if (apply) {
    try {
      await pgClient.query(
        'UPDATE sermon SET duration = $1 WHERE id = $2 AND duration IS NULL',
        [duration, row.id],
      );
    } catch (error) {
      return { status: 'failed', reason: `ошибка записи в БД: ${errorMessage(error)}` };
    }
  }

  return { status: 'filled', duration };
}

async function backfillSermons(pgClient, minioClient, { apply, samples }) {
  const { rows } = await pgClient.query(
    'SELECT id, "audio-url" FROM sermon WHERE duration IS NULL AND "audio-url" IS NOT NULL ORDER BY id',
  );

  let filled = 0;
  const skipped = [];
  const failed = [];

  for (const row of rows) {
    const result = await processSermonRow(pgClient, minioClient, row, apply);
    if (result.status === 'filled') {
      filled += 1;
      if (samples.length < 5) {
        samples.push({ id: row.id, duration: result.duration });
      }
    } else if (result.status === 'skipped') {
      skipped.push({ id: row.id, reason: result.reason });
      console.warn(`⚠️  Проповедь ${row.id}: ${result.reason}`);
    } else {
      failed.push({ id: row.id, reason: result.reason });
      console.warn(`❌ Проповедь ${row.id}: ${result.reason}`);
    }
    await sleep(INTER_ROW_DELAY_MS);
  }

  return { total: rows.length, filled, skipped, failed };
}

const formatDuration = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${seconds} с (${minutes}:${String(rest).padStart(2, '0')})`;
};

function printIssueList(title, issues) {
  if (!issues.length) {
    return;
  }
  console.log('');
  console.log(`   ${title} (id): ${issues.map(({ id }) => id).join(', ')}`);
  for (const { id, reason } of issues) {
    console.log(`      проповедь ${id}: ${reason}`);
  }
}

function printSummary({ apply, sermons, samples }) {
  console.log('');
  console.log(apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):');
  console.log(
    `   проповеди: всего ${sermons.total}, заполнено ${sermons.filled}, пропущено ${sermons.skipped.length}, ошибок ${sermons.failed.length}`,
  );
  printIssueList('Пропущено', sermons.skipped);
  printIssueList('Ошибки', sermons.failed);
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
