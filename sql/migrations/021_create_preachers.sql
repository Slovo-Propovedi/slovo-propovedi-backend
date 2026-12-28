-- =============================================================================
-- Migration 021: preachers and sermon_preacher tables (2026-12-28)
-- =============================================================================
--
-- Adds the preachers catalog (`preachers`: name + optional cover avatar via
-- `avatar_cover_id`) and the many-to-many link table `sermon_preacher` between
-- sermons and preachers. Sermon, playlist and section responses embed
-- `preachers`, and sermon create/update accept `preacherIds` to sync the links.
--
-- `sermon_preacher` deliberately uses a COMPOSITE PRIMARY KEY
-- (sermon_id, preacher_id) — NO surrogate `id` and NO `position` (unlike
-- `playlist_sermons_sermon`, which needs a surrogate `id` + `position` for
-- drag-and-drop ordering). Preacher order on a sermon carries no meaning: the
-- composite PK enforces pair uniqueness and serves `sermon_id` lookups, while
-- `idx_sermon_preacher_preacher_id` covers reverse `preacher_id` lookups.
--
-- `preachers.name` is intentionally NOT UNIQUE: namesakes are allowed.
-- `avatar_cover_id` references `covers(id)` ON DELETE SET NULL (like
-- `sermon.cover_id`): deleting a cover keeps the preacher with no avatar.
--
-- APPLY BEFORE deploying the tag that serves the preacher contract: the
-- preacher module reads `preachers` / `sermon_preacher` on every endpoint and
-- sermon/playlist/section responses read `preachers`, so the tables must exist
-- before the new code runs. After deploying, run the backfill
-- `npm run backfill-preachers` (dry-run by default, then `--apply`) to populate
-- preachers and links from existing sermons — until then `preachers` is empty.
--
-- This migration is IDEMPOTENT — safe to run more than once:
--   * CREATE TABLE IF NOT EXISTS
--   * PK / FK constraints are guarded by pg_constraint existence checks by name
--     (Postgres has no `ADD CONSTRAINT IF NOT EXISTS`)
--   * CREATE INDEX IF NOT EXISTS
--
-- Fresh databases get the same tables + constraints + index directly from
-- sql/bootstrap.sql (same names), so running this migration there is a no-op.
-- Requires PostgreSQL 18+ (native uuidv7(), as sql/bootstrap.sql).
--
-- Run as the DB owner, e.g.:
--   psql -h <host> -U <user> -d <db> -f sql/migrations/021_create_preachers.sql
--
-- REVERT (rollback on a broken deploy):
--   DROP TABLE IF EXISTS sermon_preacher;
--   DROP TABLE IF EXISTS preachers;
-- =============================================================================

-- 1. Preacher records and the sermon <-> preacher link table.
CREATE TABLE IF NOT EXISTS preachers (
    id uuid DEFAULT uuidv7() NOT NULL,
    name character varying(200) NOT NULL,
    avatar_cover_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Composite PK (sermon_id, preacher_id) — no surrogate id and no position.
CREATE TABLE IF NOT EXISTS sermon_preacher (
    sermon_id uuid NOT NULL,
    preacher_id uuid NOT NULL
);

-- 2. Constraints guarded by name so re-runs are no-ops.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PK_preachers_id') THEN
        ALTER TABLE preachers ADD CONSTRAINT "PK_preachers_id" PRIMARY KEY (id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PK_sermon_preacher') THEN
        ALTER TABLE sermon_preacher ADD CONSTRAINT "PK_sermon_preacher"
            PRIMARY KEY (sermon_id, preacher_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_preachers_avatar_cover_id') THEN
        ALTER TABLE preachers ADD CONSTRAINT "FK_preachers_avatar_cover_id"
            FOREIGN KEY (avatar_cover_id) REFERENCES covers(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_sermon_preacher_sermon') THEN
        ALTER TABLE sermon_preacher ADD CONSTRAINT "FK_sermon_preacher_sermon"
            FOREIGN KEY (sermon_id) REFERENCES sermon(id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_sermon_preacher_preacher') THEN
        ALTER TABLE sermon_preacher ADD CONSTRAINT "FK_sermon_preacher_preacher"
            FOREIGN KEY (preacher_id) REFERENCES preachers(id) ON DELETE CASCADE;
    END IF;
END $$;

-- 3. Reverse FK lookup index (sermon_id lookups are covered by the PK prefix).
CREATE INDEX IF NOT EXISTS idx_sermon_preacher_preacher_id ON sermon_preacher USING btree (preacher_id);
