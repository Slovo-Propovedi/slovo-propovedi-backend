-- =============================================================================
-- Migration 016: covers table + nullable cover_id on sermon/playlist (2026-12-03)
-- =============================================================================
--
-- Adds the server-authoritative cover record (colours + blurhash computed from
-- the stored image) and an optional cover reference on sermons/playlists.
-- Responses embed the cover and derive `artwork` from it; the existing
-- `artwork` column is kept unchanged for backward compatibility.
--
-- The colours are nullable by design: a row may exist before values are
-- computed and PATCH /covers/{id} can reset a colour to NULL.
--
-- `file_name` is the MinIO object name, so one image has exactly one cover —
-- enforced by the unique constraint (POST /covers is idempotent by fileName).
--
-- ON DELETE SET NULL: deleting a cover row must not delete the sermon or
-- playlist that referenced it; it simply falls back to the artwork string.
--
-- This migration is IDEMPOTENT — safe to run more than once:
--   * CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS / CREATE INDEX IF EXISTS
--   * constraints are guarded by pg_constraint existence checks
--
-- Fresh databases get the same objects directly from sql/bootstrap.sql, so
-- running this migration there is a no-op.
--
-- Run as the DB owner, e.g.:
--   psql -h <host> -U <user> -d <db> -f sql/migrations/016_covers.sql
--
-- REVERT (rollback on a broken deploy):
--   ALTER TABLE sermon DROP CONSTRAINT IF EXISTS "FK_sermon_cover_id";
--   ALTER TABLE playlist DROP CONSTRAINT IF EXISTS "FK_playlist_cover_id";
--   DROP INDEX IF EXISTS idx_sermon_cover_id;
--   DROP INDEX IF EXISTS idx_playlist_cover_id;
--   ALTER TABLE sermon DROP COLUMN IF EXISTS cover_id;
--   ALTER TABLE playlist DROP COLUMN IF EXISTS cover_id;
--   DROP TABLE IF EXISTS covers;
-- =============================================================================

-- 1. Cover records.
CREATE TABLE IF NOT EXISTS covers (
    id uuid DEFAULT uuidv7() NOT NULL,
    file_name character varying NOT NULL,
    primary_color character varying,
    bottom_color character varying,
    blurhash character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- 2. Optional references from the content tables.
ALTER TABLE sermon ADD COLUMN IF NOT EXISTS cover_id uuid;
ALTER TABLE playlist ADD COLUMN IF NOT EXISTS cover_id uuid;

-- 3. Constraints guarded by name so re-runs are no-ops.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'PK_covers_id') THEN
        ALTER TABLE covers ADD CONSTRAINT "PK_covers_id" PRIMARY KEY (id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'UQ_covers_file_name') THEN
        ALTER TABLE covers ADD CONSTRAINT "UQ_covers_file_name" UNIQUE (file_name);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_sermon_cover_id') THEN
        ALTER TABLE sermon ADD CONSTRAINT "FK_sermon_cover_id"
            FOREIGN KEY (cover_id) REFERENCES covers(id) ON DELETE SET NULL;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_playlist_cover_id') THEN
        ALTER TABLE playlist ADD CONSTRAINT "FK_playlist_cover_id"
            FOREIGN KEY (cover_id) REFERENCES covers(id) ON DELETE SET NULL;
    END IF;
END $$;

-- 4. FK lookup indexes (cover joins on every catalog response).
CREATE INDEX IF NOT EXISTS idx_sermon_cover_id ON sermon USING btree (cover_id);
CREATE INDEX IF NOT EXISTS idx_playlist_cover_id ON playlist USING btree (cover_id);
