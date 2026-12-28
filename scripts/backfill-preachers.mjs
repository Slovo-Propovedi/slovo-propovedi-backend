#!/usr/bin/env node

/**
 * Backfills the preachers catalog and sermon links from `sermon.artist`
 * (migration 021), and optionally recomputes the stored playlist aggregates
 * (migration 022, --recalc-aggregates).
 *
 * Phase a creates one preacher per distinct non-empty `sermon.artist` when
 * no preacher with that exact name exists. Phase b links every sermon to the
 * preacher with the same exact name (ON CONFLICT DO NOTHING). Phase c (only
 * with --recalc-aggregates) recomputes `playlist.duration_seconds` and
 * `playlist_preacher` for ALL playlists with the same set-based SQL as
 * PlaylistAggregatesService.
 *
 * DRY-RUN by default: prints the plan and writes nothing. Idempotent —
 * repeated `--apply --recalc-aggregates` runs change nothing.
 *
 * Run `node scripts/backfill-preachers.mjs --help` for the usage in Russian.
 */

import { Client as PgClient } from 'pg';

const USAGE = `
Бэкфилл проповедников (preachers + sermon_preacher) из sermon.artist
и опциональный пересчёт хранимых агрегатов плейлистов (миграции 021/022).

По умолчанию выполняется DRY-RUN: печатает план и ничего не записывает.

Использование:
  npm run backfill-preachers [флаги]
  node --env-file-if-exists=.env scripts/backfill-preachers.mjs [флаги]

Флаги:
  --apply               записать проповедников и связи в БД (без флага — только план)
  --recalc-aggregates   пересчитать duration_seconds и playlist_preacher для всех плейлистов
  -h, --help            показать эту справку

Фазы:
  a. Создать проповедника для каждого DISTINCT sermon.artist (не пустой),
     если проповедника с таким ТОЧНЫМ именем ещё нет.
  b. Связать каждую проповедь с проповедником с тем же точным именем
     (ON CONFLICT DO NOTHING).
  c. При --recalc-aggregates пересчитать duration_seconds (all-or-nothing:
     любая NULL-длительность → NULL, пустой плейлист → 0) и playlist_preacher
     по всем плейлистам.

Переменные окружения (как в src/db/typeorm.module.ts):
  POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB
`;

function parseArgs(argv) {
  const args = { apply: false, recalcAggregates: false };
  for (const arg of argv) {
    if (arg === '--apply') {
      args.apply = true;
    } else if (arg === '--recalc-aggregates') {
      args.recalcAggregates = true;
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

// Phase a — one preacher per distinct non-empty artist (exact name match).
// Dry-run plans the inserts without writing; idByName maps a planned new
// preacher to null so phase b can still count its links.
async function backfillPreachers(pgClient, apply) {
  const { rows: artists } = await pgClient.query(
    `SELECT DISTINCT artist
       FROM sermon
      WHERE artist IS NOT NULL AND artist <> ''
      ORDER BY artist`,
  );

  let created = 0;
  let existing = 0;
  const idByName = new Map();

  for (const { artist } of artists) {
    const { rows } = await pgClient.query(
      'SELECT id FROM preachers WHERE name = $1 ORDER BY id LIMIT 1',
      [artist],
    );
    if (rows.length) {
      idByName.set(artist, rows[0].id);
      existing += 1;
      continue;
    }

    if (apply) {
      const { rows: inserted } = await pgClient.query(
        'INSERT INTO preachers (name) VALUES ($1) RETURNING id',
        [artist],
      );
      idByName.set(artist, inserted[0].id);
    } else {
      idByName.set(artist, null);
    }
    created += 1;
  }

  return { total: artists.length, created, existing, idByName };
}

// Phase b — link every non-empty-artist sermon to the exact-name preacher.
async function backfillSermonLinks(pgClient, idByName, apply) {
  const { rows: sermons } = await pgClient.query(
    `SELECT id, artist
       FROM sermon
      WHERE artist IS NOT NULL AND artist <> ''
      ORDER BY id`,
  );

  let created = 0;
  let existing = 0;
  let missing = 0;

  for (const sermon of sermons) {
    if (!idByName.has(sermon.artist)) {
      missing += 1;
      continue;
    }
    const preacherId = idByName.get(sermon.artist);

    // Dry-run planned this preacher in phase a; the link will be created with it.
    if (preacherId === null) {
      created += 1;
      continue;
    }

    if (apply) {
      const result = await pgClient.query(
        `INSERT INTO sermon_preacher (sermon_id, preacher_id)
         VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [sermon.id, preacherId],
      );
      if (result.rowCount > 0) {
        created += 1;
      } else {
        existing += 1;
      }
      continue;
    }

    const { rowCount } = await pgClient.query(
      'SELECT 1 FROM sermon_preacher WHERE sermon_id = $1 AND preacher_id = $2',
      [sermon.id, preacherId],
    );
    if (rowCount > 0) {
      existing += 1;
    } else {
      created += 1;
    }
  }

  return { total: sermons.length, created, existing, missing };
}

// Phase c (dry-run) — plan counts over all playlists using the same
// all-or-nothing expression as the recalc.
async function planPlaylistAggregates(pgClient) {
  const { rows } = await pgClient.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE p.duration_seconds IS NULL)::int AS "currentlyNull",
            COUNT(*) FILTER (
              WHERE CASE WHEN calc.playlist_id IS NULL THEN 0 ELSE calc.duration END IS NOT NULL
            )::int AS "withComputedDuration"
       FROM playlist p
       LEFT JOIN (
         SELECT ps."playlistId" AS playlist_id,
                CASE WHEN COUNT(*) = COUNT(s.duration)
                     THEN COALESCE(SUM(s.duration), 0)
                     ELSE NULL END AS duration
           FROM playlist_sermons_sermon ps
           JOIN sermon s ON s.id = ps."sermonId"
          GROUP BY ps."playlistId"
       ) calc ON calc.playlist_id = p.id`,
  );
  const { total, currentlyNull, withComputedDuration } = rows[0];
  return { total, currentlyNull, withComputedDuration };
}

// Phase c (apply) — same set-based SQL as PlaylistAggregatesService, for ALL
// playlists (no ANY($1) filter, no EntityManager).
async function recalcPlaylistAggregates(pgClient) {
  await pgClient.query(
    `UPDATE playlist
        SET duration_seconds = sub.duration
       FROM (
         SELECT ps."playlistId" AS playlist_id,
                CASE WHEN COUNT(*) = COUNT(s.duration) THEN COALESCE(SUM(s.duration), 0) ELSE NULL END AS duration
           FROM playlist_sermons_sermon ps
           JOIN sermon s ON s.id = ps."sermonId"
          GROUP BY ps."playlistId"
       ) sub
      WHERE playlist.id = sub.playlist_id`,
  );

  await pgClient.query(
    `UPDATE playlist
        SET duration_seconds = 0
      WHERE duration_seconds IS DISTINCT FROM 0
        AND NOT EXISTS (
          SELECT 1 FROM playlist_sermons_sermon ps WHERE ps."playlistId" = playlist.id
        )`,
  );

  await pgClient.query('DELETE FROM playlist_preacher');
  const inserted = await pgClient.query(
    `INSERT INTO playlist_preacher (playlist_id, preacher_id)
     SELECT DISTINCT ps."playlistId", sp.preacher_id
       FROM playlist_sermons_sermon ps
       JOIN sermon_preacher sp ON sp.sermon_id = ps."sermonId"`,
  );

  const { rows } = await pgClient.query(
    'SELECT COUNT(*)::int AS total FROM playlist',
  );
  return { total: rows[0].total, preacherLinks: inserted.rowCount };
}

function printSummary({ apply, preachers, links, aggregates }) {
  console.log('');
  console.log(apply ? '📊 Итог (записано):' : '📊 Итог (dry-run, ничего не записано):');
  console.log(
    `   проповедники: всего ${preachers.total}, создано ${preachers.created}, уже были ${preachers.existing}`,
  );
  console.log(
    `   связи sermon_preacher: проповедей ${links.total}, создано ${links.created}, уже были ${links.existing}, без проповедника ${links.missing}`,
  );
  if (aggregates && apply) {
    console.log(
      `   агрегаты плейлистов: пересчитано ${aggregates.total}, строк playlist_preacher ${aggregates.preacherLinks}`,
    );
  }
  if (aggregates && !apply) {
    console.log(
      `   агрегаты плейлистов: всего ${aggregates.total}, сейчас duration_seconds IS NULL ${aggregates.currentlyNull}, получат значения по расчёту ${aggregates.withComputedDuration}`,
    );
  }
  if (!apply) {
    console.log('');
    console.log('   Для записи повторите с --apply (и --recalc-aggregates для пересчёта агрегатов).');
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

  try {
    await pgClient.connect();
    console.log(`🐘 PostgreSQL: ${process.env.POSTGRES_DB}@${process.env.POSTGRES_HOST}`);
    console.log(
      `📄 Режим: ${args.apply ? 'APPLY' : 'DRY-RUN'}${args.recalcAggregates ? ' + пересчёт агрегатов' : ''}`,
    );

    if (args.apply) {
      await pgClient.query('BEGIN');
    }
    try {
      const preachers = await backfillPreachers(pgClient, args.apply);
      const links = await backfillSermonLinks(pgClient, preachers.idByName, args.apply);

      let aggregates;
      if (args.recalcAggregates) {
        aggregates = args.apply
          ? await recalcPlaylistAggregates(pgClient)
          : await planPlaylistAggregates(pgClient);
      }

      if (args.apply) {
        await pgClient.query('COMMIT');
      }
      printSummary({ apply: args.apply, preachers, links, aggregates });
    } catch (error) {
      if (args.apply) {
        await pgClient.query('ROLLBACK');
      }
      throw error;
    }
  } finally {
    await pgClient.end();
  }
}

main().catch((error) => {
  console.error(`❌ ${error.message}`);
  process.exit(1);
});
