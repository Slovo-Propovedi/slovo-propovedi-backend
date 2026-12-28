-- =============================================================================
-- Migration 022: stored playlist aggregates — duration_seconds + playlist_preacher (2026-12-28)
-- =============================================================================
--
-- Adds the stored playlist aggregates required by the 0.27.0 contract:
--   * `playlist.duration_seconds` — total duration of the playlist's sermons in
--     seconds, maintained by mutation-time recalculation (all-or-nothing: NULL
--     until computed, never a partial sum);
--   * `playlist_preacher` — the many-to-many link between playlists and their
--     preachers, so `preachers` can be served without scanning every sermon.
--
-- `playlist_preacher` deliberately uses a COMPOSITE PRIMARY KEY
-- (playlist_id, preacher_id) — NO surrogate `id` and NO `position` (the same
-- motivation as `sermon_preacher` from migration 021, unlike
-- `playlist_sermons_sermon`, which needs a surrogate `id` + `position` for
-- drag-and-drop ordering). Preacher order on a playlist is not part of the
-- model: the composite PK enforces pair uniqueness and serves `playlist_id`
-- lookups, while `idx_playlist_preacher_preacher_id` covers reverse
-- `preacher_id` lookups.
--
-- APPLY BEFORE deploying the tag that serves the playlist aggregates: playlist
-- and section responses read `duration_seconds` and `playlist_preacher` on
-- every request (sermon responses embed playlists too), so the column and the
-- table must exist before the new code runs. After deploying, run the backfill
-- `npm run backfill-preachers` — it also recomputes the aggregates; until then
-- `duration_seconds` stays NULL and `playlist_preacher` is empty for old rows.
--
-- This migration is IDEMPOTENT — safe to run more than once:
--   * ALTER TABLE ... ADD COLUMN IF NOT EXISTS
--   * CREATE TABLE IF NOT EXISTS
--   * PK / FK constraints are guarded by pg_constraint existence checks by name
--     (Postgres has no `ADD CONSTRAINT IF NOT EXISTS`)
--   * CREATE INDEX IF NOT EXISTS
--
-- Fresh databases get the same column + table + constraints + index directly
-- from sql/bootstrap.sql (same names), so running this migration there is a
-- no-op. Requires PostgreSQL 18+ (native uuidv7(), as sql/bootstrap.sql).
--
-- Run as the DB owner, e.g.:
--   psql -h <host> -U <user> -d <db> -f sql/migrations/022_playlist_aggregates.sql
--
-- REVERT (rollback on a broken deploy):
--   DROP TABLE IF EXISTS playlist_preacher;
--   ALTER TABLE playlist DROP COLUMN IF EXISTS duration_seconds;
-- =============================================================================

-- 1. Stored total duration (NULL until backfill/recompute — all-or-nothing).
ALTER TABLE playlist ADD COLUMN IF NOT EXISTS duration_seconds integer;

-- Composite PK (playlist_id, preacher_id) — no surrogate id and no position.
CREATE TABLE IF NOT EXISTS playlist_preacher (
    playlist_id uuid NOT NULL,
    preacher_id uuid NOT NULL
);

-- 2. Constraints guarded by name so re-runs are no-ops.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PK_playlist_preacher') THEN
        ALTER TABLE playlist_preacher ADD CONSTRAINT "PK_playlist_preacher"
            PRIMARY KEY (playlist_id, preacher_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_playlist_preacher_playlist') THEN
        ALTER TABLE playlist_preacher ADD CONSTRAINT "FK_playlist_preacher_playlist"
            FOREIGN KEY (playlist_id) REFERENCES playlist(id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_playlist_preacher_preacher') THEN
        ALTER TABLE playlist_preacher ADD CONSTRAINT "FK_playlist_preacher_preacher"
            FOREIGN KEY (preacher_id) REFERENCES preachers(id) ON DELETE CASCADE;
    END IF;
END $$;

-- 3. Reverse FK lookup index (playlist_id lookups are covered by the PK prefix).
CREATE INDEX IF NOT EXISTS idx_playlist_preacher_preacher_id ON playlist_preacher USING btree (preacher_id);
