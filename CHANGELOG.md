# Changelog

All notable changes are auto-generated from [conventional commits](https://www.conventionalcommits.org/) at release time via `npm run bump-version`.

## [0.25.1] - 2026-12-28

### Features
- preacherIds uuid format (spec 0.27.1, #165)

### Maintenance
- replace stale scaffold with contract smoke suite (#165)

## [0.25.0] - 2026-12-28

### Features
- backfill-preachers with playlist aggregate recalc (#165)
- aggregate recalc hooks for playlist/preacher mutations (#165)
- preacherIds sync + stored playlist aggregate maintenance (#165)
- preacher sermons endpoint + preachers projections (#165)
- preacher module — entity, CRUD and search (#165)
- stored playlist aggregates — duration_seconds + playlist_preacher (migration 022, #165)
- regenerate validation schemas from published spec 0.27.0 (#165)
- preachers and sermon_preacher tables (migration 021, #165)
- generate preacher contract schemas (spec 0.26.1, #165)

### Bug Fixes
- ignore .opencode changes in bump-version dirty check
- review fixes — SERIALIZABLE remove, own findSermons response DTO, ordering nits (#165)
- backfill retry/backoff and full-scan duration option (#165)

### Maintenance
- bump package-lock.json version in bump-version script
- update packages
- replace pinned ubuntu runs-on with ubuntu-latest

## [0.24.0] - 2026-12-25

### Features
- add duration field with migration, projections and backfill script (#165)

### Bug Fixes
- align tests with nullable duration field (#165)

## [0.23.2] - 2026-12-15

### Bug Fixes
- revert typescript to v6 and block its majors in renovate
- update dependency helmet to v9

### Maintenance
- update dependency typescript to v7
- update dependency node-notifier to v12
- update dependency node to v26
- update dependency detect-terminal to v3
- update actions/setup-node action to v7
- update actions/checkout action to v7
- update dependency js-yaml to v5.6.0
- update devdependencies (non-major)
- update dependency typeorm to v1.1.4
- update dependency helmet to v8.3.1

## [0.23.1] - 2026-12-04

### Features
- expose the original image dimensions on covers

## [0.23.0] - 2026-12-04

### Features
- add a sort direction to the covers list

## [0.22.1] - 2026-12-04

### Bug Fixes
- replace skip/take with offset/limit in the sermon page query

## [0.22.0] - 2026-12-03

### Features
- add covers sorting by name, upload date and uuid

### Bug Fixes
- coerce numeric query params in the covers list endpoint

## [0.21.0] - 2026-12-03

### Features
- add a searchable label to covers
- backfill covers for existing artwork

## [0.20.0] - 2026-12-03

### Features
- save a recalculated blurhash via PATCH and support the linear flag

## [0.19.0] - 2026-12-03

### Features
- add covers module (table, server-side colors, blurhash, endpoints)

### Maintenance
- bump forgejo runner to ubuntu-26.04

## [0.18.3] - 2026-12-02

### Features
- live run link in remote job (port from mobile)
- sync push mirrors before dispatch
- run Renovate on GitHub-hosted runners
- run checks on GitHub-hosted runners with local fallback

### Bug Fixes
- serialize fallback checks against deploys

### Maintenance
- update dependencies
- update default agents models
- update devdependencies (non-major)
- update typeorm stack
- run full verification once as a dedicated final task
- drop push_mirrors-sync step
- extend CI wait window for hosted runner queue
- fix workflow tool
- use real MCP names in researcher example
- remove dead exa/kagi MCP references

## [0.18.2] - 2026-11-04

### Maintenance
- adopt host buildx builder via idempotent buildx create
- switch release deploy to Forgejo container registry

## [0.18.1] - 2026-11-03

### Maintenance
- update nestjs
- update devdependencies (non-major)
- mandate plan-protocol format before plan_save
- forgejo board mirroring and FORGEJO_TOKEN setup guide
- gitattributes eol for opencode tools
- forgejo taskstoissues, skills sync guard, maintenance docs
- add TDD/plan-implement workflow skills and spec-kit agent rules

## [0.18.0] - 2026-10-27

### Features
- serve stored objects with an immutable Cache-Control

## [0.17.0] - 2026-10-27

### Features
- store card-size WebP previews of images

### Maintenance
- fix the secret scopes listed in .env.example
- take the buildx builder name from the BUILDX_BUILDER org variable

## [0.16.1] - 2026-10-26

### Bug Fixes
- reject non-http(s) youtubeUrl and artwork
- guard sermon file cleanup and stop serving fb2 as XML
- override vulnerable body-parser and multer

### Maintenance
- drop pinned package versions from the dependency debt entry
- regenerate schemas from the published spec
- add .omc/state to gitignore
- pin VPS host key from the VPS_SSH_KNOWN_HOSTS secret
- update devdependencies (non-major)
- update dependency @nestjs/swagger to v12.0.4

## [0.16.0] - 2026-10-23

### Features
- rekey existing uuid primary keys to uuidv7 (migration 015)
- switch uuid primary keys to native uuidv7 (PostgreSQL 18)
- add created_at to sermon/playlist and date_trunc date sort
- support local-spec generation via OPENAPI_SPEC_PATH
- rate limit auth endpoints
- resurrect bothOnAndUnder as bottom-stacked title placement

### Bug Fixes
- call native uuidv7() without schema qualification
- keep created_at ms-exact for the date keyset cursor
- map upload size errors and harden reorder input invariants
- bound request payloads and add search token cap
- prevent user enumeration and internal error leaks
- enforce upload limits and file name validation
- revoke sessions on password change
- harden deploy pipeline and container
- patch npm audit findings
- upgrade dependencies to latest, pin typescript for eslint

### Maintenance
- align DB and API docs with created_at/uuidv7 and ms-exact keyset
- document created_at, date sorting and uuidv7 migrations
- regenerate schemas from published spec
- low-severity hardening batch
- update opencode config
- update nestjs
- add husky pre-commit hook with lint-staged
- remove unused dependencies
- tighten version-bound wording from review
- stop pinning package versions in documentation
- update dependency zod to v4.6.7

## [0.15.1] - 2026-10-16

### Bug Fixes
- reject invalid and expired tokens with 401 in optional auth

## [0.15.0] - 2026-10-10

### Features
- make /feature-flags/me public with optional auth and uniform rules
- add GET feature-flag overrides endpoint
- add feature flags module with per-user overrides
- fail fast on required env/deploy vars, drop prod defaults

### Bug Fixes
- add missing idx_section_position to bootstrap
- align feature_flag_override index naming between bootstrap and migrations
- add migration 010 for feature_flag_override.created_at on existing databases

### Refactors
- harden feature-flag override upsert and remove
- derive feature-flag DTOs from generated schemas
- remove ADMIN_FRONTEND_HOSTNAME env variable and its CORS origin

### Maintenance
- pin missing JWT_SECRET behavior in AuthGuard spec
- list overrides read endpoint in module index

## [0.14.1] - 2026-10-07

### ⚠ BREAKING CHANGES
- upgrade deps to NestJS 12, TypeORM 1.1, TS7 build toolchain

### Maintenance
- drop docker-dependent smoke step (no docker daemon on runner)
- update docs for NestJS 12 + tsgo toolchain, record nestjs-zod overrides debt
- add /health smoke tests to ci.yml and release.yml
- update nestjs to v11.2.7
- update dependency zod to v4.6.5
- lock file maintenance

## [0.14.0] - 2026-10-06

### Features
- manage invidious instances for sermon import

## [0.13.0] - 2026-10-05

### Features
- allow deleting unreferenced audio and text files

## [0.12.0] - 2026-10-05

### Features
- accept m4a audio uploads

### Maintenance
- regenerate zod schemas from openAPI 0.18.2
- update opencode agents models
- deprecate bothOnAndUnder slide title location value

## [0.11.0] - 2026-09-24

### Features
- add sort and order params to sermons and playlists lists
- add orphan file management endpoints with scan limit
- notify session when model failover activates
- profile plugin with adaptive model failover
- profile plugin with adaptive model failover

### Bug Fixes
- change reviewer model in opencode profile configs
- bound failover error-body read to 2KB
- pin markdown-defined subagents via frontmatter, not registry

### Maintenance
- update reivewer agent model in opencode
- update nestjs to v11.2.5
- update devdependencies (non-major)
- add project-local model profiles and agent config

## [0.10.0] - 2026-09-15

### Features
- source CORS origins and docs spec URL from env vars

### Maintenance
- update generated schemas and script for generate schemas
- add .env.example, document DOCS_HOSTNAME and friends
- update devdependencies (non-major)
- update dependency zod to v4.6.5
- group version-locked package stacks
- add Renovate for dependency updates

## [0.9.4] - 2026-09-08

### Refactors
- make vps-deploy.sh verify infra instead of provisioning it

## [0.9.3] - 2026-09-07

### Maintenance
- upgrade dependencies to latest compatible versions

## [0.9.2] - 2026-09-04

### Bug Fixes
- allow app.slovo-propovedi.ru in CORS allowed origins

### Maintenance
- update variables in release workflow
- mark 2026-08-18 incident cleanup as completed
- record DB locale fix for Cyrillic search (2026-08-18)

## [0.9.1] - 2026-08-18

### Maintenance
- add db search case-sensitivity runbook

## [0.9.0] - 2026-08-17

### Features
- add offset pagination to sermons playlists and users lists
- parse verse segments and book-only references in upload filenames
- support disjoint verse segments and optional scripture fields
- parse chapter ranges in upload-sermons filenames
- support chapter range in sermon scripture reference

### Bug Fixes
- harden chapter-range verse consistency

### Maintenance
- drop false newest-first wording and complete dto test matrix
- fix stale sql path prefixes and align spec version references
- pin guard edges and fix review nits

## [0.8.1] - 2026-08-17

### Maintenance
- raise container limits for larger VPS (memory 1g, buildx 2.4 cpu)

## [0.8.0] - 2026-08-16

### Features
- dedupe sermons by title with playlist attach, interactive-only password
- add bulk sermon upload CLI (scripts/upload-sermons.mjs)

### Bug Fixes
- replace join explosion with linear graph assembly in findAll
- coerce null description to empty string in sermon and playlist services
- send empty description, case-insensitive dedup, orphan warning in upload CLI
- reject title-less filenames and narrow track-prefix stripping in upload CLI
- harden sermon upload CLI per code review
- correct post-deploy cleanup docs and route WARN to stderr

### Maintenance
- add post-deploy Docker cleanup to vps-deploy.sh

## [0.7.0] - 2026-08-16

### Features
- add full-text search to GET /playlists

## [0.6.0] - 2026-08-15

### Features
- add GET /sermons/distinct-values endpoint (distinct artists/books for autocomplete)

### Bug Fixes
- filter tab/newline-only values in distinct-values endpoint

## [0.5.0] - 2026-08-15

### Features
- support optional sectionsIds when creating a playlist

## [0.4.0] - 2026-08-14

### Features
- relevance-ranked word-order-independent sermon search (FTS)

### Bug Fixes
- make sermon search case-insensitive for Cyrillic

### Maintenance
- fix Dockerfile lint warnings

## [0.3.0] - 2026-08-14

### Features
- rotate refresh tokens on refresh
- add logout with refresh-token denylist
- add user roles (admin/moderator/user) with role-based access control

### Maintenance
- changelog entries generated by bump-version only; document public content GETs
- rewrite validation-pipeline for standalone backend (Russian, external spec, drop stale monorepo paths and non-existent class-validator layer)
- strip frontend leaks, reframe endpoint map to backend impl, drop redundant self-labels

## [0.2.0] - 2026-08-13

### Features
- forbid self-delete and last-admin removal (403 guard)
- full CRUD + change-password backend (controller, service, DTOs, tests)

### Maintenance
- add standalone docs/ (modules, contracts, architecture, conventions, db), AGENTS.md, update README
- add update ConflictException coverage for unique violation

## [0.1.1] - 2026-08-13

### Bug Fixes
- filter CI status by context in release workflow

## [0.1.0] - 2026-08-13

### Features
- add case-insensitive sermon search
- add playlists field to PlaylistSermon and setup pre-commit type-check hook
- restrict sermon audio to MP3, add middle transform option, allow PDF/FB2 uploads
- add cover reuse and drag-and-drop reordering
- login by username instead of email
- phase 11 cleanup — strict mode, dead code removal, sermon entity fix, CI docs, server URL
- migrate to Zod input+output validation
- presigned URLs, PgBouncer support, keyset pagination, GIN index for 200 concurrent users
- disable Swagger in backend, move OpenAPI spec to standalone service
- extend DTOs and services for many-to-many relations
- add health endpoint
- fix, add Makefile and .vault
- align backend endpoints with OpenAPI spec
- update Dockerfile from backend
- added nginx and update uploadFile method
- section-playlist relation and update sevices methods
- update relations
- sermons added
- added readme file

### Bug Fixes
- send null for cleared nullable fields in forms and regenerate types
- correct HTTP error codes and add position to section response
- populate nested playlists sections and sermons in API response
- normalize entities on create/findOne/update (fix 500 when relations attached)
- make files bucket public-read (s3:GetObject) so stored URLs stop 403ing
- default undefined relation arrays to [] in findAll (fix GET list 500)
- make @UploadedFile param a permissive ZodDto (strict global pipe → 500)
- return sections:[] and sermons:[] on create (match @ZodResponse contract, fix 500)
- return playlists:[] on create (match @ZodResponse contract, fix 500)
- remove redundant class-validator ValidationPipe
- drop whitelist from global ValidationPipe (stripped zod DTO props → login 500)
- move js-yaml to runtime dependencies (loaded unconditionally in main.ts)
- bump node 18->20 (global File for orval-generated zod schemas)
- --legacy-peer-deps on prod install too (orval/prettier peer conflict)
- npm install --legacy-peer-deps (orval/prettier peer conflict)
- add http code for login endpoint
- harden OpenAPI spec for correct Zod schema generation
- limit Node.js heap during build to prevent server OOM
- update Dockerfile, added build for server(9)
- update Dockerfile, added build for server(8)
- update Dockerfile, added build for server(7)
- update Dockerfile, added build for server(7)
- update Dockerfile, added build for server(6)
- update Dockerfile, added build for server(5)
- update Dockerfile, added build for server(4)
- update Dockerfile, added build for server(3)
- update Dockerfile, added build for server(2)
- update Dockerfile, added build for server(1)
- update Dockerfile, added build for server
- update package.json

### Refactors
- rename SWAGGER_* env vars to DOCS_*
- move openAPI.yaml to docs repo, fetch spec from remote URL, remove local yaml

### Maintenance
- use node 24 in docker and release workflow
- bump node to 24
- add Forgejo Actions CI/CD with self-contained deploy
- add .env to gitignore
- fix jest coverageDirectory for standalone repo
- apply prettier formatting to playlist and section services
- update openapi spec version
- format generated schemas with prettier in gen-schemas script
- enable strict Zod object validation in orval
- regenerate Zod schemas from updated OpenAPI spec
- format some files
- fix stale controller specs
- phase 1 - Set up OpenAPI-first Zod validation

### Other
- update docs
- added swagger and edit docs
- first commit
