-- =============================================================================
-- Bootstrap schema for the slovo-propovedi backend
-- =============================================================================
--
-- The backend used to auto-create its schema via TypeORM `synchronize: true`.
-- Since the switch to PgBouncer (transaction mode) — where DDL must not run
-- through the connection pooler — the schema is provisioned once from this
-- file instead (`synchronize: false` in `backend/src/db/typeorm.module.ts`).
--
-- When to run it:
--   * On a FRESH database only. Existing installations keep their schema
--     (it was created by TypeORM synchronize and matches this file exactly).
--   * As a database superuser or as the DB owner, e.g.:
--       psql -h <host> -U <user> -d <db> -f sql/bootstrap.sql
--
-- The DDL below is exactly what TypeORM 0.3.17 `synchronize` produces for the
-- entities in `backend/src/**/*.entity.ts` (verified against a throwaway
-- instance). Constraint names are TypeORM's generated identifiers, except for
-- hand-maintained names (surrogate join-table PKs/UQ pairs, the `role` CHECK on
-- "user", and the revoked_refresh_token constraints) which match the manual
-- migrations so re-running them on a fresh database is a no-op.
-- =============================================================================

-- uuid PKs are generated with the native uuidv7() (PostgreSQL >= 18,
-- pg_catalog built-in), time-ordered for index locality. There is no
-- uuid-ossp dependency: fresh installs require PostgreSQL 18.

-- ---------------------------------------------------------------------------
-- user (admin/moderator/user accounts)
-- ---------------------------------------------------------------------------
CREATE TABLE "user" (
    id uuid DEFAULT uuidv7() NOT NULL,
    name character varying NOT NULL,
    email character varying NOT NULL,
    username character varying NOT NULL,
    password character varying NOT NULL,
    -- Three-tier role (admin / moderator / user), least-privilege default.
    -- The CHECK is a hand-maintained addition (TypeORM varchar has no CHECK);
    -- the constraint name matches sql/migrations/002_add_user_roles.sql so the
    -- migration is a no-op on fresh databases.
    role character varying DEFAULT 'user'::character varying NOT NULL,
    -- Session version: bumped on password change, mirrored in access/refresh
    -- tokens; a mismatch invalidates the token (mirrors migration 011).
    token_version integer DEFAULT 0 NOT NULL,
    CONSTRAINT user_role_check CHECK (role IN ('admin', 'moderator', 'user'))
);

-- ---------------------------------------------------------------------------
-- revoked_refresh_token (logout denylist — sha256 hashes of revoked refresh tokens)
-- ---------------------------------------------------------------------------
CREATE TABLE revoked_refresh_token (
    id uuid DEFAULT uuidv7() NOT NULL,
    token_hash character varying NOT NULL,
    user_id uuid NOT NULL,
    revoked_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

-- ---------------------------------------------------------------------------
-- invidious_instance (admin-managed Invidious instances for sermon import)
-- ---------------------------------------------------------------------------
-- `serial` matches TypeORM `@PrimaryGeneratedColumn()`: an integer column with
-- a `nextval('invidious_instance_id_seq')` default. The ascending id doubles as
-- the display order; PUT rewrites every row so ids mirror the requested order.
CREATE TABLE invidious_instance (
    id serial NOT NULL,
    url character varying NOT NULL
);

-- ---------------------------------------------------------------------------
-- feature_flag / feature_flag_override (remote feature toggles)
-- ---------------------------------------------------------------------------
-- feature_flag holds the global default per feature key; feature_flag_override
-- holds per-user exceptions ("grant" | "deny"), at most one row per pair.
-- Mirrors sql/migrations/009_feature_flags.sql.
CREATE TABLE feature_flag (
    id uuid DEFAULT uuidv7() NOT NULL,
    key character varying NOT NULL,
    title character varying NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE feature_flag_override (
    id uuid DEFAULT uuidv7() NOT NULL,
    flag_id uuid NOT NULL,
    user_id uuid NOT NULL,
    -- "grant" | "deny"
    value character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- ---------------------------------------------------------------------------
-- covers (server-computed colours + blurhash of a stored image)
-- ---------------------------------------------------------------------------
-- One row per stored image (`file_name` is the MinIO object name, unique).
-- Colour/blurhash columns are nullable: a row may exist before values are
-- computed and PATCH can reset a colour. `label` is a searchable display name
-- and never replaces `file_name`. `file_uploaded_at` is the MinIO object's
-- lastModified (nullable until the backfill fills it). `image_width` /
-- `image_height` are the ORIGINAL image's pixel dimensions (nullable until the
-- backfill fills them) and drive the client placeholder aspect. Mirrors
-- sql/migrations/016_covers.sql, 017_add_cover_label.sql,
-- 018_add_cover_file_uploaded_at.sql and 019_add_cover_image_dimensions.sql.
CREATE TABLE covers (
    id uuid DEFAULT uuidv7() NOT NULL,
    file_name character varying NOT NULL,
    label character varying,
    primary_color character varying,
    bottom_color character varying,
    blurhash character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    file_uploaded_at timestamp with time zone,
    image_width integer,
    image_height integer
);

-- ---------------------------------------------------------------------------
-- preachers (preachers catalog — optional avatar cover)
-- ---------------------------------------------------------------------------
-- `name` is intentionally NOT unique (namesakes are allowed). `avatar_cover_id`
-- references `covers(id)` ON DELETE SET NULL (same policy as sermon.cover_id).
-- Mirrors sql/migrations/021_create_preachers.sql.
CREATE TABLE preachers (
    id uuid DEFAULT uuidv7() NOT NULL,
    name character varying(200) NOT NULL,
    avatar_cover_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- ---------------------------------------------------------------------------
-- sermon
-- ---------------------------------------------------------------------------
CREATE TABLE sermon (
    id uuid DEFAULT uuidv7() NOT NULL,
    title character varying NOT NULL,
    description character varying NOT NULL,
    "text-file-url" character varying,
    "audio-url" character varying,
    "youtube-url" character varying,
    artist character varying NOT NULL,
    artwork character varying NOT NULL,
    -- Optional server-computed cover; takes precedence over artwork in responses.
    cover_id uuid,
    book character varying,
    -- Chapter range support (OpenAPI 0.12.0): a single value stays a JSON
    -- number (3), a range becomes a JSON array ([10, 11]) — mirrors the
    -- adjacent `verse` column and migration sql/migrations/007_chapter_range.sql.
    chapter json,
    verse json,
    -- Full-text search vector (word-order-independent, relevance-ranked search
    -- via ts_rank). STORED GENERATED — PostgreSQL >= 12. The expression is the
    -- source of truth for the searchable fields/weights and MUST stay in sync
    -- with sql/migrations/005_sermon_search_tsvector.sql and
    -- buildSearchVectorExpression() in src/sermon/sermon.service.ts.
    search_vector tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('russian', coalesce(title, '')), 'A')
        || setweight(to_tsvector('russian', coalesce(artist, '')), 'B')
        || setweight(to_tsvector('russian', coalesce(book, '')), 'B')
        || setweight(to_tsvector('russian', coalesce(description, '')), 'D')
    ) STORED,
    -- Creation date — sort=date orders by it (truncated to milliseconds to
    -- match the keyset cursor precision). Mirrors migration 013.
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    -- Audio duration in whole seconds; nullable until the backfill fills it
    -- from the audio file. Mirrors migration 020.
    duration integer
);

-- ---------------------------------------------------------------------------
-- section
-- ---------------------------------------------------------------------------
CREATE TABLE section (
    id uuid DEFAULT uuidv7() NOT NULL,
    title character varying NOT NULL,
    description character varying,
    -- Global order of sections (drag-and-drop reordering on the admin dashboard).
    "position" integer NOT NULL DEFAULT 0,
    "items-size" character varying NOT NULL,
    "items-rows" integer,
    transform character varying NOT NULL,
    "is-description-title-on-slide-large" boolean DEFAULT false NOT NULL,
    "where-is-slide-title-located" character varying DEFAULT 'under'::character varying NOT NULL,
    "border-radius" boolean DEFAULT false NOT NULL
);

-- ---------------------------------------------------------------------------
-- playlist
-- ---------------------------------------------------------------------------
CREATE TABLE playlist (
    id uuid DEFAULT uuidv7() NOT NULL,
    title character varying NOT NULL,
    description character varying NOT NULL,
    artwork character varying NOT NULL,
    -- Optional server-computed cover; takes precedence over artwork in responses.
    cover_id uuid,
    -- Full-text search vector (word-order-independent, relevance-ranked search
    -- via ts_rank). STORED GENERATED — PostgreSQL >= 12. The expression is the
    -- source of truth for the searchable fields/weights and MUST stay in sync
    -- with sql/migrations/006_playlist_search_tsvector.sql.
    search_vector tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('russian', coalesce(title, '')), 'A')
        || setweight(to_tsvector('russian', coalesce(description, '')), 'D')
    ) STORED,
    -- Creation date — sort=date orders by it (truncated to milliseconds to
    -- match the keyset cursor precision). Mirrors migration 013.
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    -- Total duration of the playlist's sermons in seconds, maintained by
    -- mutation-time recalculation (migration 022); NULL until
    -- backfill/recompute — all-or-nothing (never a partial sum).
    duration_seconds integer
);

-- ---------------------------------------------------------------------------
-- Many-to-many join tables
--
-- playlist_sermons_sermon / section_playlists_playlist are backed by explicit
-- join entities (PlaylistSermonJoinEntity / SectionPlaylistJoinEntity) with a
-- surrogate `id` primary key plus a UNIQUE constraint on the FK pair — the pair
-- uniqueness preserves the old composite PK invariant ("a sermon is in a
-- playlist at most once") — and carry `position` for drag-and-drop ordering.
--
-- sermon_preacher (SermonPreacherJoinEntity, mirrors migration 021) and
-- playlist_preacher (PlaylistPreacherJoinEntity, mirrors migration 022) instead
-- have COMPOSITE PRIMARY KEYs (sermon_id, preacher_id) and (playlist_id,
-- preacher_id) and NO surrogate `id` / `position`: preacher order on a sermon
-- or playlist is not part of the model.
-- ---------------------------------------------------------------------------
CREATE TABLE playlist_sermons_sermon (
    id uuid DEFAULT uuidv7() NOT NULL,
    "playlistId" uuid NOT NULL,
    "sermonId" uuid NOT NULL,
    -- Order of sermons within a playlist (drag-and-drop reordering on the admin dashboard).
    "position" integer NOT NULL DEFAULT 0
);

CREATE TABLE section_playlists_playlist (
    id uuid DEFAULT uuidv7() NOT NULL,
    "sectionId" uuid NOT NULL,
    "playlistId" uuid NOT NULL,
    -- Order of playlists within a section (drag-and-drop reordering on the admin dashboard).
    "position" integer NOT NULL DEFAULT 0
);

CREATE TABLE sermon_preacher (
    sermon_id uuid NOT NULL,
    preacher_id uuid NOT NULL
);

CREATE TABLE playlist_preacher (
    playlist_id uuid NOT NULL,
    preacher_id uuid NOT NULL
);

-- ---------------------------------------------------------------------------
-- Primary keys
-- ---------------------------------------------------------------------------
ALTER TABLE ONLY "user"
    ADD CONSTRAINT "PK_cace4a159ff9f2512dd42373760" PRIMARY KEY (id);
ALTER TABLE ONLY sermon
    ADD CONSTRAINT "PK_5c7cabe5be42b0840c247c9f14c" PRIMARY KEY (id);
ALTER TABLE ONLY section
    ADD CONSTRAINT "PK_3c41d2d699384cc5e8eac54777d" PRIMARY KEY (id);
ALTER TABLE ONLY playlist
    ADD CONSTRAINT "PK_538c2893e2024fabc7ae65ad142" PRIMARY KEY (id);
ALTER TABLE ONLY playlist_sermons_sermon
    ADD CONSTRAINT "PK_playlist_sermons_sermon_id" PRIMARY KEY (id);
ALTER TABLE ONLY section_playlists_playlist
    ADD CONSTRAINT "PK_section_playlists_playlist_id" PRIMARY KEY (id);
ALTER TABLE ONLY sermon_preacher
    ADD CONSTRAINT "PK_sermon_preacher" PRIMARY KEY (sermon_id, preacher_id);
ALTER TABLE ONLY playlist_preacher
    ADD CONSTRAINT "PK_playlist_preacher" PRIMARY KEY (playlist_id, preacher_id);
ALTER TABLE ONLY revoked_refresh_token
    ADD CONSTRAINT "PK_revoked_refresh_token" PRIMARY KEY (id);
ALTER TABLE ONLY invidious_instance
    ADD CONSTRAINT "PK_invidious_instance_id" PRIMARY KEY (id);
ALTER TABLE ONLY feature_flag
    ADD CONSTRAINT "PK_feature_flag_id" PRIMARY KEY (id);
ALTER TABLE ONLY feature_flag_override
    ADD CONSTRAINT "PK_feature_flag_override_id" PRIMARY KEY (id);
ALTER TABLE ONLY covers
    ADD CONSTRAINT "PK_covers_id" PRIMARY KEY (id);
ALTER TABLE ONLY preachers
    ADD CONSTRAINT "PK_preachers_id" PRIMARY KEY (id);

-- ---------------------------------------------------------------------------
-- Unique constraints
-- ---------------------------------------------------------------------------
-- No UNIQUE on preachers.name (namesakes are allowed); sermon_preacher and
-- playlist_preacher pair uniqueness is enforced by their composite PRIMARY KEYs
-- above (migrations 021 and 022).
ALTER TABLE ONLY "user"
    ADD CONSTRAINT "UQ_e12875dfb3b1d92d7d7c5377e22" UNIQUE (email);
ALTER TABLE ONLY "user"
    ADD CONSTRAINT "UQ_78a916df40e02a9deb1c4b75edb" UNIQUE (username);
ALTER TABLE ONLY playlist_sermons_sermon
    ADD CONSTRAINT "UQ_playlist_sermons_sermon_pair" UNIQUE ("playlistId", "sermonId");
ALTER TABLE ONLY section_playlists_playlist
    ADD CONSTRAINT "UQ_section_playlists_playlist_pair" UNIQUE ("sectionId", "playlistId");
ALTER TABLE ONLY revoked_refresh_token
    ADD CONSTRAINT "UQ_revoked_refresh_token_token_hash" UNIQUE (token_hash);
ALTER TABLE ONLY invidious_instance
    ADD CONSTRAINT "UQ_invidious_instance_url" UNIQUE (url);
ALTER TABLE ONLY feature_flag
    ADD CONSTRAINT "UQ_feature_flag_key" UNIQUE (key);
ALTER TABLE ONLY feature_flag_override
    ADD CONSTRAINT "UQ_feature_flag_override_pair" UNIQUE (flag_id, user_id);
ALTER TABLE ONLY covers
    ADD CONSTRAINT "UQ_covers_file_name" UNIQUE (file_name);

-- ---------------------------------------------------------------------------
-- Indexes (join-table FK lookups)
-- ---------------------------------------------------------------------------
CREATE INDEX "IDX_5ce6a49a1e80041f94cb5152fe" ON playlist_sermons_sermon USING btree ("playlistId");
CREATE INDEX "IDX_7fd858f1b2a29fa7a6a5ab2c77" ON playlist_sermons_sermon USING btree ("sermonId");
CREATE INDEX "IDX_39bacf40bb28fa91cdf8c3e1ea" ON section_playlists_playlist USING btree ("playlistId");
CREATE INDEX "IDX_7e60b48429a43494fcd98f0a70" ON section_playlists_playlist USING btree ("sectionId");
-- Reverse FK lookup on sermon_preacher (preacher_id; sermon_id is covered by the composite PK) — mirrors migration 021.
CREATE INDEX idx_sermon_preacher_preacher_id ON sermon_preacher USING btree (preacher_id);
-- Reverse FK lookup on playlist_preacher (preacher_id; playlist_id is covered by the composite PK) — mirrors migration 022.
CREATE INDEX idx_playlist_preacher_preacher_id ON playlist_preacher USING btree (preacher_id);
-- Global section ordering (reorder + list endpoints) — mirrors migration 001.
CREATE INDEX idx_section_position ON section USING btree (position);
-- GIN index for full-text search (search_vector @@ tsquery) — mirrors migration 005.
CREATE INDEX "IDX_sermon_search_vector" ON sermon USING gin (search_vector);
-- GIN index for playlist full-text search (search_vector @@ tsquery) — mirrors migration 006.
CREATE INDEX "IDX_playlist_search_vector" ON playlist USING gin (search_vector);
-- Index for per-user override lookups (GET /feature-flags/me reads by user_id) — mirrors migration 009.
CREATE INDEX ix_feature_flag_override_user ON feature_flag_override USING btree (user_id);
-- Cover FK lookups (joins embedding the cover) — mirrors migration 016.
CREATE INDEX idx_sermon_cover_id ON sermon USING btree (cover_id);
CREATE INDEX idx_playlist_cover_id ON playlist USING btree (cover_id);

-- ---------------------------------------------------------------------------
-- Foreign keys
-- ---------------------------------------------------------------------------
ALTER TABLE ONLY playlist_sermons_sermon
    ADD CONSTRAINT "FK_5ce6a49a1e80041f94cb5152fe3" FOREIGN KEY ("playlistId") REFERENCES playlist(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY playlist_sermons_sermon
    ADD CONSTRAINT "FK_7fd858f1b2a29fa7a6a5ab2c77f" FOREIGN KEY ("sermonId") REFERENCES sermon(id) ON DELETE CASCADE;
ALTER TABLE ONLY section_playlists_playlist
    ADD CONSTRAINT "FK_39bacf40bb28fa91cdf8c3e1eab" FOREIGN KEY ("playlistId") REFERENCES playlist(id) ON DELETE CASCADE;
ALTER TABLE ONLY section_playlists_playlist
    ADD CONSTRAINT "FK_7e60b48429a43494fcd98f0a70a" FOREIGN KEY ("sectionId") REFERENCES section(id) ON UPDATE CASCADE ON DELETE CASCADE;
ALTER TABLE ONLY sermon
    ADD CONSTRAINT "FK_sermon_cover_id" FOREIGN KEY (cover_id) REFERENCES covers(id) ON DELETE SET NULL;
ALTER TABLE ONLY playlist
    ADD CONSTRAINT "FK_playlist_cover_id" FOREIGN KEY (cover_id) REFERENCES covers(id) ON DELETE SET NULL;
ALTER TABLE ONLY preachers
    ADD CONSTRAINT "FK_preachers_avatar_cover_id" FOREIGN KEY (avatar_cover_id) REFERENCES covers(id) ON DELETE SET NULL;
ALTER TABLE ONLY sermon_preacher
    ADD CONSTRAINT "FK_sermon_preacher_sermon" FOREIGN KEY (sermon_id) REFERENCES sermon(id) ON DELETE CASCADE;
ALTER TABLE ONLY sermon_preacher
    ADD CONSTRAINT "FK_sermon_preacher_preacher" FOREIGN KEY (preacher_id) REFERENCES preachers(id) ON DELETE CASCADE;
ALTER TABLE ONLY playlist_preacher
    ADD CONSTRAINT "FK_playlist_preacher_playlist" FOREIGN KEY (playlist_id) REFERENCES playlist(id) ON DELETE CASCADE;
ALTER TABLE ONLY playlist_preacher
    ADD CONSTRAINT "FK_playlist_preacher_preacher" FOREIGN KEY (preacher_id) REFERENCES preachers(id) ON DELETE CASCADE;
ALTER TABLE ONLY revoked_refresh_token
    ADD CONSTRAINT "FK_revoked_refresh_token_user" FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE;
ALTER TABLE ONLY feature_flag_override
    ADD CONSTRAINT "FK_feature_flag_override_flag" FOREIGN KEY (flag_id) REFERENCES feature_flag(id) ON DELETE CASCADE;
ALTER TABLE ONLY feature_flag_override
    ADD CONSTRAINT "FK_feature_flag_override_user" FOREIGN KEY (user_id) REFERENCES "user"(id) ON DELETE CASCADE;

-- ---------------------------------------------------------------------------
-- Seed data
-- ---------------------------------------------------------------------------
-- The features the mobile app already gates on, disabled by default. Mirrors
-- the seed in sql/migrations/009_feature_flags.sql (idempotent).
INSERT INTO feature_flag (key, title, enabled)
VALUES
    ('read', 'Читать', false),
    ('study', 'Учиться', false)
ON CONFLICT (key) DO NOTHING;
