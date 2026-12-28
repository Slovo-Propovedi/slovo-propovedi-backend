# База данных: TypeORM, сущности, связи, миграции

Как backend подключается к PostgreSQL, какие сущности и связи описаны в TypeORM, как выглядит схема БД (ASCII-диаграмма) и как она провижионируется (ручной SQL вместо `synchronize`).

**Слой:** backend (persistence)
**Статус:** актуально

## TypeORM-конфиг: `src/db/typeorm.module.ts`

Модуль `TypeOrmModule` — чисто конфигурационный (без контроллера/сервиса), `forRootAsync` читает env через `ConfigService`.

| Параметр | Значение | Комментарий |
|----------|----------|-------------|
| `type` | `'postgres'` | СУБД |
| `host` | `POSTGRES_HOST` | в проде — `slovo-pgbouncer` (PgBouncer впереди) |
| `port` | `POSTGRES_PORT` (def `5432`) | в проде — `6432`; валидируется как integer |
| `username` / `password` / `database` | `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | подключение |
| `synchronize` | `false` | DDL не идёт через пулер |
| `installExtensions` | `false` | расширения не нужны и не создаются рантаймом: uuid-PK по умолчанию — нативный `uuidv7()` (PostgreSQL ≥ 18 для свежей установки), схема — только из `sql/bootstrap.sql` |
| `poolSize` | `5` | маленький клиентский пул (PgBouncer уже пулит) |
| `entities` | `src/**/*.entity.{js,ts}` + `node_modules/nestjs-admin/**/*.entity.js` | glob-автозагрузка сущностей |

> ⚠️ Три флага (`synchronize: false`, `installExtensions: false`, `poolSize: 5`) — осознанная настройка под **PgBouncer (transaction mode)**. Через пулер нельзя гонять DDL, поэтому схема провижионируется из SQL-файлов, а не из ORM-миграций. Расширения не устанавливаются вовсе: uuid по умолчанию генерирует встроенная функция `uuidv7()`, поэтому `uuid-ossp` не нужен ни на свежей, ни на существующей БД. Подробная мотивация — комментарий в `typeorm.module.ts` и [`architecture.md`](./architecture.md).

## Сущности и связи

Четырнадцать сущностей загружаются по glob-шаблону (11 на диске + 3 по миграциям 021/022; файлы сущностей проповедников появляются в следующих шагах #165). Все, кроме `InvidiousInstanceEntity`, `SermonPreacherJoinEntity` и `PlaylistPreacherJoinEntity`, — с uuid-PK (`@PrimaryGeneratedColumn('uuid')`); на уровне БД default — нативный `uuidv7()` (time-ordered, PostgreSQL ≥ 18; расширение `uuid-ossp` не используется). У `InvidiousInstanceEntity` PK — автоинкрементный integer, у `SermonPreacherJoinEntity` (`sermon_id`, `preacher_id`) и `PlaylistPreacherJoinEntity` (`playlist_id`, `preacher_id`) — составной PK через `@PrimaryColumn`.

### `User` — таблица `user`

`src/users/entities/user.entity.ts`. Аккаунты с ролями (`admin` / `moderator` / `user`, см. [`modules/users.md`](./modules/users.md)).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `name` | varchar | NOT NULL |
| `email` | varchar | UNIQUE |
| `username` | varchar | UNIQUE |
| `password` | varchar | bcrypt-хэш |
| `role` | varchar | NOT NULL, default `'user'`, CHECK `(role IN ('admin','moderator','user'))` |
| `token_version` | integer | NOT NULL, default `0` — версия сессии; бампается при смене пароля, сверяется `AuthGuard` и `refreshTokens` |

### `RevokedRefreshToken` — таблица `revoked_refresh_token`

`src/auth/entities/revoked-refresh-token.entity.ts`. Denylist отозванных refresh-токенов — через `logout` **и ротацию** в `refreshTokens` (см. [`modules/auth.md`](./modules/auth.md)).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `token_hash` | varchar | **UNIQUE** — ключ поиска denylist; guard от повторного logout и параллельной ротации (`ON CONFLICT DO NOTHING`) |
| `user_id` | uuid | FK → `user`(id), `ON DELETE CASCADE` |
| `revoked_at` | timestamptz | NOT NULL, default `now()` |
| `expires_at` | timestamptz | NOT NULL — зеркало `exp` токена; после этой даты токен и так просрочен, строка — мусор (чистится opportunistic purge) |

Хранится **sha256-хэш** токена, не сам токен — утечка БД не позволяет «оживить» refresh-токен.

### `SermonEntity` — таблица `sermon`

`src/sermon/entities/sermon.entity.ts`.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `title` | varchar | NOT NULL |
| `description` | varchar | NOT NULL |
| `text-file-url` | varchar | nullable |
| `audio-url` | varchar | nullable |
| `youtube-url` | varchar | nullable |
| `artist` | varchar | NOT NULL |
| `artwork` | varchar | NOT NULL |
| `cover_id` | uuid | nullable, FK → `covers(id)` `ON DELETE SET NULL`; в ответе приоритетнее `artwork` |
| `book` | varchar | nullable |
| `chapter` | json | nullable (`number \| number[]`) — одиночная глава или диапазон `[start, end]` |
| `verse` | json | nullable (`number \| number[] \| (number \| number[])[]`) — стих, диапазон или список отрезков `[[9,18],20]` |
| `created_at` | timestamptz | NOT NULL, default `now()` (`@CreateDateColumn`) — дата добавления; ключ `sort=date` и keyset-курсора |
| `duration` | integer | nullable — длительность аудиозаписи в секундах; заполняется create/update и бэкфиллом из аудиофайла; `null` — неизвестна |

Связи: `@OneToMany(() => PlaylistSermonJoinEntity, join => join.sermon, { cascade: true })` → `playlistJoins`; плюс M2M с проповедниками через `SermonPreacherJoinEntity` (`sermon_preacher`, см. ниже) — в ответе проецируется в массив `preachers`.

### `PlaylistEntity` — таблица `playlist`

`src/playlist/entities/playlist.entity.ts`.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `title` | varchar | NOT NULL |
| `description` | varchar | NOT NULL |
| `artwork` | varchar | NOT NULL |
| `cover_id` | uuid | nullable, FK → `covers(id)` `ON DELETE SET NULL`; в ответе приоритетнее `artwork` |
| `created_at` | timestamptz | NOT NULL, default `now()` (`@CreateDateColumn`) — дата добавления; ключ `sort=date` |
| `duration_seconds` | integer | nullable — суммарная длительность проповедей плейлиста в секундах, хранимая и пересчитываемая при мутациях (migration 022); `NULL` до бэкфилла/пересчёта — all-or-nothing (никогда не частичная сумма) |

Связи: `@OneToMany → SectionPlaylistJoinEntity` (`sectionJoins`, cascade), `@OneToMany → PlaylistSermonJoinEntity` (`sermonJoins`, cascade), `@OneToMany → PlaylistPreacherJoinEntity` (`preacherJoins`, см. ниже; файл сущности появится в следующих шагах #165) — в ответе проецируется в `preachers`.

### `CoverEntity` — таблица `covers`

`src/covers/entities/cover.entity.ts`. Обложка с серверными цветами и BlurHash (см. [`modules/covers.md`](./modules/covers.md)).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `file_name` | varchar | NOT NULL, **UNIQUE** — имя объекта в bucket `files` |
| `label` | varchar | nullable — название обложки для поиска |
| `primary_color` | varchar | nullable, `#RRGGBB` |
| `bottom_color` | varchar | nullable, `#RRGGBB` |
| `blurhash` | varchar | nullable |
| `file_uploaded_at` | timestamptz | nullable — `lastModified` файла в MinIO (дата загрузки изображения); заполняется create/PATCH и бэкфиллом |
| `image_width` | integer | nullable — ширина **оригинального** изображения в пикселях; заполняется create/PATCH и бэкфиллом размеров |
| `image_height` | integer | nullable — высота **оригинального** изображения в пикселях; заполняется create/PATCH и бэкфиллом размеров |
| `created_at` | timestamptz | NOT NULL, default `now()` |

Связи: `SermonEntity.cover` и `PlaylistEntity.cover` — `@ManyToOne` на `covers(id)` с `ON DELETE SET NULL` (удаление обложки не удаляет контент, он откатывается на `artwork`); `PreacherEntity` ссылается на `covers(id)` через `avatar_cover_id` с тем же `ON DELETE SET NULL` (при удалении обложки `avatar` проповедника становится `null`).

### `PreacherEntity` — таблица `preachers`

`src/preacher/entities/preacher.entity.ts`. Проповедник — отдельная сущность каталога (спека 0.26.1) с ФИО и опциональной аватаркой из `covers`.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK (`PK_preachers_id`), default `uuidv7()` |
| `name` | varchar(200) | NOT NULL; **не UNIQUE** — однофамильцы допускаются (длина 200 — как `maxLength: 200` в OpenAPI `PreacherEntity`/`CreatePreacherDto`) |
| `avatar_cover_id` | uuid | nullable, FK → `covers(id)` `ON DELETE SET NULL` (`FK_preachers_avatar_cover_id`) — аватарка через обложку |
| `created_at` | timestamptz | NOT NULL, default `now()` (`@CreateDateColumn`) |

В БД хранится только FK `avatar_cover_id` (колонки `avatar` в таблице нет); поле `avatar` (`string \| null`) в ответах — публичный URL аватарки, строящийся по `file_name` связанной записи `covers` (`null`, если аватарка не назначена). Связь с проповедями — N:M через `SermonPreacherJoinEntity` (`sermon_preacher`). Таблица и начальные связи с существующими проповедями наполняются бэкфиллом `npm run backfill-preachers` после миграции 021. Пути к файлам сущностей указаны для модуля `src/preacher/` (сами TypeORM-сущности и модуль добавляются следующими шагами #165; DDL фиксируется заранее миграцией 021).

### `SermonPreacherJoinEntity` — таблица `sermon_preacher`

`src/preacher/entities/sermon-preacher-join.entity.ts`. Join «проповедь ↔ проповедник» (M2M) без порядка следования.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `sermon_id` | uuid | NOT NULL, FK → `sermon(id)` `ON DELETE CASCADE` (`FK_sermon_preacher_sermon`); первая часть составного PK `PK_sermon_preacher (sermon_id, preacher_id)` |
| `preacher_id` | uuid | NOT NULL, FK → `preachers(id)` `ON DELETE CASCADE` (`FK_sermon_preacher_preacher`); вторая часть составного PK; индекс `idx_sermon_preacher_preacher_id` для выборок проповедей проповедника |

> ⚠️ Осознанное отличие от `playlist_sermons_sermon` и `section_playlists_playlist`: здесь **составной PK `(sermon_id, preacher_id)`** (`@PrimaryColumn` на обеих колонках), **без суррогатного `id` и без `position`**, и отдельный UNIQUE на пару не нужен (уникальность пары — сам PK). Порядок проповедников у проповеди не моделируется; суррогатный `id` + UNIQUE на пару в соседних join-таблицах существуют ради колонки `position` (история — миграция `001_add_positions.sql`). Отдельный индекс по одному `sermon_id` тоже не нужен — его покрывает левый префикс составного PK. Каскадное удаление связей срабатывает при удалении как проповеди, так и проповедника; сами проповеди и проповедники не удаляются.

### `PlaylistPreacherJoinEntity` — таблица `playlist_preacher`

`src/preacher/entities/playlist-preacher-join.entity.ts` (файл появится в следующих шагах #165). Join «плейлист ↔ проповедник» (M2M) без порядка следования; хранимый агрегат проповедников плейлиста (migration 022).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `playlist_id` | uuid | NOT NULL, FK → `playlist(id)` `ON DELETE CASCADE` (`FK_playlist_preacher_playlist`); первая часть составного PK `PK_playlist_preacher (playlist_id, preacher_id)` |
| `preacher_id` | uuid | NOT NULL, FK → `preachers(id)` `ON DELETE CASCADE` (`FK_playlist_preacher_preacher`); вторая часть составного PK; индекс `idx_playlist_preacher_preacher_id` для выборок плейлистов проповедника |

> ⚠️ Та же мотивация, что у `sermon_preacher` (migration 021): **составной PK `(playlist_id, preacher_id)`**, **без суррогатного `id` и без `position`**, отдельный UNIQUE на пару не нужен, индекс по `playlist_id` покрывает левый префикс PK. Каскадное удаление связей срабатывает при удалении как плейлиста, так и проповедника; сами плейлисты и проповедники не удаляются.

### `PlaylistSermonJoinEntity` — таблица `playlist_sermons_sermon`

`src/playlist/entities/playlist-sermon-join.entity.ts`. Join «проповедь в плейлисте» с порядком.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK (суррогатный) |
| `playlistId` | uuid | FK → playlist, CASCADE; UNIQUE(`playlistId`,`sermonId`) |
| `sermonId` | uuid | FK → sermon, CASCADE |
| `position` | int | NOT NULL default 0 |

### `SectionEntity` — таблица `section`

`src/section/entities/section.entity.ts`. См. enums и колонки в [`modules/section.md`](./modules/section.md).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `title` | varchar | NOT NULL |
| `description` | varchar | nullable |
| `position` | int | NOT NULL default 0 (глобальный порядок); индекс `idx_section_position` |
| `items-size` / `transform` | varchar | enums |
| `items-rows` | int | nullable |
| `is-description-title-on-slide-large` | boolean | default false |
| `where-is-slide-title-located` | varchar | default `'under'` |
| `border-radius` | boolean | default false |

Связь: `@OneToMany → SectionPlaylistJoinEntity` (`playlistJoins`, cascade).

### `SectionPlaylistJoinEntity` — таблица `section_playlists_playlist`

`src/section/entities/section-playlist-join.entity.ts`. Join «плейлист в разделе».

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK (суррогатный) |
| `sectionId` | uuid | FK → section, CASCADE; UNIQUE(`sectionId`,`playlistId`) |
| `playlistId` | uuid | FK → playlist, CASCADE |
| `position` | int | NOT NULL default 0 |

### `InvidiousInstanceEntity` — таблица `invidious_instance`

`src/invidious-instances/entities/invidious-instance.entity.ts`. Админ-управляемый список Invidious-инстансов для формы импорта проповедей (см. [`modules/invidious-instances.md`](./modules/invidious-instances.md)).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | integer | PK, автоинкремент (`serial`; `@PrimaryGeneratedColumn()`) |
| `url` | varchar | NOT NULL, **UNIQUE** (`UQ_invidious_instance_url`) |

> ✅ Единственная сущность с **integer-PK**: `id` не используется как доменный идентификатор (только React-ключ), а возрастающий порядок id служит порядком отображения — `PUT` переписывает все строки, поэтому id повторяют порядок массива.

### `FeatureFlag` — таблица `feature_flag`

`src/feature-flags/entities/feature-flag.entity.ts`. Глобальный дефолт удалённого фича-флага (см. [`modules/feature-flags.md`](./modules/feature-flags.md)).

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `key` | varchar | NOT NULL, **UNIQUE** (`UQ_feature_flag_key`) — `^[a-z][a-z0-9-]*$` |
| `title` | varchar | NOT NULL |
| `enabled` | boolean | NOT NULL, default `false` |
| `created_at` | timestamptz | NOT NULL, default `now()` |
| `updated_at` | timestamptz | NOT NULL, default `now()` |

### `FeatureFlagOverride` — таблица `feature_flag_override`

`src/feature-flags/entities/feature-flag-override.entity.ts`. Пер-пользовательское исключение (`grant` / `deny`) к глобальному дефолту флага.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK |
| `flag_id` | uuid | FK → `feature_flag`(id), `ON DELETE CASCADE`; UNIQUE(`flag_id`, `user_id`) |
| `user_id` | uuid | FK → `user`(id), `ON DELETE CASCADE` |
| `value` | varchar | NOT NULL, `'grant' \| 'deny'` |
| `created_at` | timestamptz | NOT NULL, default `now()` |

> ✅ Композитный UNIQUE `UQ_feature_flag_override_pair` гарантирует не более одной строки на пару `(flag, user)`; `setOverride` — атомарный upsert. Обе FK-колонки каскадны, поэтому удаление флага или пользователя уносит его исключения. Поиск исключений пользователя (`GET /feature-flags/me`) опирается на индекс `ix_feature_flag_override_user`(`user_id`); `created_at` служит ключом детерминированного порядка в `GET /feature-flags/:id/overrides`.

## Карта отношений (ASCII ER)

```
 user
 ──────────────
  id (PK, uuid)
  name
  email (UQ)
  username (UQ)
  password            (bcrypt)
  role                (default 'user', CHECK admin/moderator/user)
  token_version       (default 0; смена пароля отзывает сессии)
  │
  │ 1:N
  ▼
 revoked_refresh_token
 ──────────────
  id (PK, uuid)
  token_hash (UQ)     (sha256 хэш refresh-токена, denylist logout)
  user_id (FK -> user, CASCADE)
  revoked_at          (default now())
  expires_at          (= exp токена)

 sermon ────────────────────────────┐
 ──────────────                     │ 1:N
  id (PK, uuid)                     │
  title                             ▼
  description        ┌────────────────────────────────┐
  text-file-url      │ playlist_sermons_sermon        │
  audio-url          │  id (PK, uuid)  -- surrogate   │
  youtube-url        │  "playlistId" (FK -> playlist) │  N:1
  artist             │  "sermonId"   (FK -> sermon)   │
  artwork            │  position                      │
  book               └────────────────────────────────┘
  chapter                        ▲
  verse                           │ 1:N
  created_at                      │
                                  │
 playlist ────────────────────────┘
 ──────────────
  id (PK, uuid)
  title
  description
  artwork
  created_at
                                  ▲
                                  │ 1:N
  ┌─────────────────────────────────────┐
  │ section_playlists_playlist          │
  │  id (PK, uuid)  -- surrogate        │
  │  "sectionId" (FK -> section)        │  N:1
  │  "playlistId" (FK -> playlist)      │
  │  position                           │
  └─────────────────────────────────────┘
            ▲
            │ 1:N
 section ───┘
 ──────────────
  id (PK, uuid)
  title
  description
  position
  items-size / items-rows
  transform
  is-description-title-on-slide-large
  where-is-slide-title-located
  border-radius

 ── Проповедники: sermon N:M preachers через sermon_preacher (migration 021) ──

 covers
 ──────────────
  id (PK, uuid)
  file_name (UQ)
   ▲
   │ 1:N (avatar_cover_id FK -> covers, ON DELETE SET NULL)
   │
 preachers                            sermon
 ──────────────                       ──────────────
  id (PK, uuid)                        id (PK, uuid)
  name           (varchar(200), не UQ) title / artist / ...
  avatar_cover_id (FK -> covers)       ...
  created_at
   │ 1:N                              │ 1:N
   │                                  │
   ▼                                  ▼
  ┌────────────────────────────────────────────────┐
  │ sermon_preacher                                │
  │   sermon_id   (PK, FK -> sermon, CASCADE)      │
  │   preacher_id (PK, FK -> preachers, CASCADE)   │
  │   -- composite PK (sermon_id, preacher_id)     │
  │   -- no surrogate id, no position              │
  └────────────────────────────────────────────────┘

  ── Хранимые агрегаты плейлиста (migration 022) ──

  playlist                         preachers
  ────────                         ──────────
   id (PK, uuid)                    id (PK, uuid)
   duration_seconds (integer, NULL) name           (varchar(200), не UQ)
   ...                              ...
    │ 1:N                              │ 1:N
    │                                  │
    ▼                                  ▼
   ┌────────────────────────────────────────────────┐
   │ playlist_preacher                              │
   │   playlist_id (PK, FK -> playlist, CASCADE)    │
   │   preacher_id (PK, FK -> preachers, CASCADE)   │
   │   -- composite PK (playlist_id, preacher_id)   │
   │   -- no surrogate id, no position              │
   └────────────────────────────────────────────────┘
```

Связи по `position` (drag-and-drop): `section.position` — глобальный порядок разделов; `playlist_sermons_sermon.position` — порядок проповедей в плейлисте; `section_playlists_playlist.position` — порядок плейлистов в разделе. Ни `sermon_preacher`, ни `playlist_preacher` в `position`-порядок **не входят**: составные PK `(sermon_id, preacher_id)` и `(playlist_id, preacher_id)` хранят только факт связи N:M между `sermon`/`playlist` и `preachers`.

> ✅ Сервисы нормализуют отношения на уровне БД: `order`-объекты в `find`/QueryBuilder сортируют join-ы по `position` ASC, чтобы не пересортировывать в памяти (`SERMON_ORDER`, `PLAYLIST_ORDER`, `SECTION_ORDER`).

## Дата добавления и точность `created_at`

`sort=date` и keyset-курсор опираются на **миллисекундную точность** `created_at`:

- `ORDER BY` сортирует по `date_trunc('milliseconds', created_at)`, а `nextCursor` собирается из `entity.createdAt.toISOString()` (JS `Date` — всегда целые миллисекунды). Поэтому усечённое значение в БД и значение из сущности совпадают **по построению**.
- Хранимые значения обязаны быть ms-точными: `now()` пишет микросекунды, и сравнение µs-значения с ms-курсором молча пропускало бы строки. Бэкфилл [`scripts/backfill-created-at.mjs`](../scripts/backfill-created-at.mjs) поэтому усекает всех кандидатов (mtime объектов MinIO и `MIN(created_at)` связанных проповедей) до целых миллисекунд.
- Драйвер `pg` парсит `timestamptz` (OID 1184) с **floor** суб-миллисекундного остатка — это закреплено спекой [`src/db/pg-timestamptz-parsing.spec.ts`](../src/db/pg-timestamptz-parsing.spec.ts). Если будущая версия `pg` начнёт округлять, `nextCursor` нужно перевести на raw-значение `date_trunc('milliseconds', created_at)::text` (шаблон — rank-raw в поисковом режиме).

> ⚠️ **Известная цена:** btree-индекса на `created_at` нет, поэтому `ORDER BY date_trunc('milliseconds', created_at), id` в keyset-режиме выполняется сортировкой отфильтрованного набора, а не index scan. При текущем масштабе каталога (сотни строк) это дёшево и принято осознанно; при росте каталога понадобится выраженный индекс по `(date_trunc('milliseconds', created_at), id)`.

## Ручной SQL вместо миграций TypeORM

Поскольку `synchronize: false`, DDL выполняется вручную. Полный набор:

| Файл | Что делает |
|------|------------|
| `sql/bootstrap.sql` | **свежая БД** (требует **PostgreSQL 18+**): таблицы `user`, `revoked_refresh_token`, `invidious_instance`, `feature_flag` + `feature_flag_override`, `sermon`, `section`, `playlist`, join-таблицы `playlist_sermons_sermon` + `section_playlists_playlist` (суррогатный `id` PK + UNIQUE FK-пара + `position`), PK, UNIQUE (`user.email`, `user.username`, `revoked_refresh_token.token_hash`, `invidious_instance.url`, `feature_flag.key`, `feature_flag_override`(`flag_id`,`user_id`), join-пары), 5 btree-индексов на FK-колонках (включая `ix_feature_flag_override_user` на `feature_flag_override.user_id`), FK с `ON DELETE/UPDATE CASCADE` (включая `revoked_refresh_token.user_id → user(id)` и обе FK `feature_flag_override`), btree-индекс `idx_section_position` на `section.position` (глобальное упорядочивание разделов), сид флагов `read`/`study`; uuid-PK default — нативный `uuidv7()` (time-ordered, без расширения `uuid-ossp`), а `sermon.created_at`/`playlist.created_at` — `timestamptz DEFAULT now() NOT NULL`. Таблица `covers` и nullable `cover_id` на `sermon`/`playlist` (FK `ON DELETE SET NULL`, btree-индексы) — зеркалят migration 016; nullable `label` на `covers` — migration 017; nullable `file_uploaded_at` — migration 018; nullable `image_width`/`image_height` — migration 019; nullable `duration` на `sermon` — migration 020; таблицы `preachers` и `sermon_preacher` (составной PK `PK_sermon_preacher (sermon_id, preacher_id)` без суррогатного `id`/`position`, FK `avatar_cover_id → covers(id) ON DELETE SET NULL`, CASCADE FK связей, индекс `idx_sermon_preacher_preacher_id`) — зеркалят migration 021; nullable `playlist.duration_seconds` и таблица `playlist_preacher` (составной PK `PK_playlist_preacher (playlist_id, preacher_id)` без суррогатного `id`/`position`, CASCADE FK связей, индекс `idx_playlist_preacher_preacher_id`) — зеркалят migration 022. Исторически соответствует выходу TypeORM `synchronize` 0.3.17 (плюс hand-maintained имена констрейнтов). |
| `sql/migrate-add-username.sql` | **существующие БД** (2026-08-06): `ADD COLUMN IF NOT EXISTS username`, backfill NULL→`'admin'` (совпадает с playbook-var `slovo_admin_user_username`), `SET NOT NULL`, пересоздание UNIQUE `UQ_78a916df40e02a9deb1c4b75edb`. Идемпотентен. |
| `sql/migrations/001_add_positions.sql` | **существующие БД** (2026-08-07): `ADD COLUMN IF NOT EXISTS position` на `section`, `playlist_sermons_sermon`, `section_playlists_playlist`; конвертация join-таблиц с составного PK на суррогатный `id` (DO-блоки, идемпотентно); backfill позиций через `ROW_NUMBER()` (guard `WHERE position = 0`); индекс `idx_section_position`. Идемпотентен. |
| `sql/migrations/002_add_user_roles.sql` | **существующие БД** (2026-08-14): `ADD COLUMN IF NOT EXISTS role` на `user`; backfill `NULL → 'admin'` (все прежние аккаунты были неявными админами); `SET DEFAULT 'user'` (least privilege для новых); `SET NOT NULL`; CHECK `user_role_check` (DO-блок, идемпотентно). Идемпотентен. |
| `sql/migrations/003_revoked_refresh_tokens.sql` | **существующие БД** (2026-08-14): `CREATE TABLE IF NOT EXISTS revoked_refresh_token`; PK, UNIQUE `token_hash`, FK `user_id → user(id) ON DELETE CASCADE` — каждый в DO-блоке с guard по `pg_constraint` (идемпотентно; на fresh-bootstrap БД — no-op). Идемпотентен. |
| `sql/migrations/004_fix_db_collation.md` | **заметка-требование к провижионингу** (2026-08-14, не SQL-миграция): БД должна создаваться с UTF-8-локалью (`--locale=ru_RU.UTF-8` / `en_US.UTF-8` при `initdb`/`POSTGRES_INITDB_ARGS`), иначе `ILIKE`/`lower()` не сворачивают регистр кириллицы (`LC_CTYPE=C`/`POSIX`). Диагностика + пересоздание существующей БД с дампом — в файле. |
| `sql/migrations/005_sermon_search_tsvector.sql` | **существующие БД** (2026-08-14): генерируемая колонка `sermon.search_vector` (`GENERATED ALWAYS AS ... STORED`, выражение — взвешенный `to_tsvector('russian', ...)` по title/artist/book/description) + GIN-индекс `IDX_sermon_search_vector`. Требует **PostgreSQL >= 12** (generated columns). Идемпотентен (`ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`). |
| `sql/migrations/006_playlist_search_tsvector.sql` | **существующие БД** (2026-08-16): генерируемая колонка `playlist.search_vector` (`GENERATED ALWAYS AS ... STORED`, выражение — взвешенный `to_tsvector('russian', ...)` по title (A) / description (D)) + GIN-индекс `IDX_playlist_search_vector`. Требует **PostgreSQL >= 12** (generated columns). Идемпотентен (`ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`). |
| `sql/migrations/007_chapter_range.sql` | **существующие БД** (2026-08-17): `sermon.chapter` `integer → json` (поддержка диапазона глав, OpenAPI 0.12.0): `ALTER TABLE ... TYPE json USING to_json(chapter)` — одиночное значение остаётся JSON-числом (`3`), диапазон становится JSON-массивом (`[10, 11]`), как у соседней колонки `verse`. DO-блок с guard по `information_schema` (`data_type = 'integer'`) — идемпотентен; на fresh-bootstrap БД (уже `json`) — no-op. Revert: `ALTER TABLE sermon ALTER COLUMN chapter TYPE integer USING (chapter::text)::integer` (падает на строках с массивом — их нужно отредактировать). |
| `sql/migrations/008_add_invidious_instances.sql` | **существующие БД** (2026-10-06): `CREATE TABLE IF NOT EXISTS invidious_instance` (integer-PK `serial` + UNIQUE `url`) для админ-списка Invidious-инстансов импорта. PK `PK_invidious_instance_id` и UNIQUE `UQ_invidious_instance_url` — каждый в DO-блоке с guard по `pg_constraint` (идемпотентно; на fresh-bootstrap БД — no-op). Revert: `DROP TABLE IF EXISTS invidious_instance`. |
| `sql/migrations/009_feature_flags.sql` | **существующие БД** (2026-10-10): `CREATE TABLE IF NOT EXISTS feature_flag` (uuid-PK, UNIQUE `key`, `enabled` default `false`, `created_at`/`updated_at`) и `feature_flag_override` (uuid-PK, `flag_id`/`user_id`, UNIQUE пара, `created_at` default `now()`) для удалённых фича-флагов. PK `PK_feature_flag_id`/`PK_feature_flag_override_id`, UNIQUE `UQ_feature_flag_key`/`UQ_feature_flag_override_pair`, FK `FK_feature_flag_override_flag` → `feature_flag`(id) и `FK_feature_flag_override_user` → `user`(id) — каждый в DO-блоке с guard по `pg_constraint` (идемпотентно; на fresh-bootstrap БД — no-op). Сид `read`/`study` (`ON CONFLICT DO NOTHING`), индекс `ix_feature_flag_override_user`(`user_id`) для выборки исключений пользователя. Revert: `DROP TABLE IF EXISTS feature_flag_override; DROP TABLE IF EXISTS feature_flag;`. |
| `sql/migrations/010_feature_flag_override_created_at.sql` | **существующие БД** (2026-10-10): `ADD COLUMN IF NOT EXISTS created_at` (`timestamp with time zone NOT NULL DEFAULT now()`) на `feature_flag_override`. Дополняет 009: колонка нужна `GET /feature-flags/:id/overrides` (`FeatureFlagOverride.createdAt`), но была вписана правкой 009 на месте, поэтому БД, где 009 уже отработала до этого, `CREATE TABLE IF NOT EXISTS` её не получит. Идемпотентен (`ADD COLUMN IF NOT EXISTS`; на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE feature_flag_override DROP COLUMN IF EXISTS created_at;`. |
| `sql/migrations/011_add_token_version.sql` | **существующие БД** (2026-10-23): `ADD COLUMN IF NOT EXISTS token_version integer DEFAULT 0 NOT NULL` на `user` — версия сессии для отзыва access/refresh-токенов при смене пароля и немедленной проверки удалённого/пониженного пользователя. **Применять до деплоя соответствующего тега**: код читает колонку на каждом аутентифицированном запросе, а схема меняется только вручную (`synchronize: false`). Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE "user" DROP COLUMN IF EXISTS token_version;`. |
| `sql/migrations/012_rehash_plaintext_passwords.sql` | **существующие БД** (2026-10-23): `CREATE EXTENSION IF NOT EXISTS pgcrypto` + `UPDATE "user" SET password = crypt(password, gen_salt('bf', 10))` для строк, чей `password` **не** начинается с `$2a$`/`$2b$`/`$2y$` — legacy-plaintext переводится в bcrypt cost 10 без смены самих кредов. Код логина больше не имеет plaintext-ветки и отвечает `401` на не-bcrypt-хэш, поэтому **миграцию применять до деплоя тега**. Идемпотентна (bcrypt-строки не трогаются). `token_version` не меняется — сессии переживают rehash. Требует `pgcrypto` (суперпользователь или trusted extension); fallback без `pgcrypto` — заменить plaintext на неиспользуемый валидный bcrypt-хэш и принудительно сбросить пароли (инструкция в шапке файла). Revert невозможен — plaintext уничтожается. |
| `sql/migrations/013_add_created_at.sql` | **существующие БД** (2026-10-23): `ADD COLUMN IF NOT EXISTS created_at` (`timestamp with time zone NOT NULL DEFAULT now()`) на `sermon` и `playlist` — дата добавления, ключ сортировки `sort=date` и keyset-курсора. На PostgreSQL 11+ `ADD COLUMN ... DEFAULT now() NOT NULL` — metadata-only (без перезаписи таблицы), но все существующие строки получают **один общий placeholder**; реальные даты восстанавливаются `scripts/backfill-created-at.mjs` (dry-run по умолчанию). Идемпотентен (`ADD COLUMN IF NOT EXISTS`; на fresh-bootstrap БД — no-op). **Применять до деплоя тега**: код читает `created_at` в каждом ответе sermon/playlist. Revert: `ALTER TABLE sermon DROP COLUMN IF EXISTS created_at; ALTER TABLE playlist DROP COLUMN IF EXISTS created_at;`. |
| `sql/migrations/014_uuid_v7_defaults.sql` | **существующие БД** (2026-10-23): `ALTER COLUMN id SET DEFAULT uuidv7()` для девяти uuid-PK (все таблицы с uuid-PK вместо `uuid_generate_v4()`); UUIDv7 time-ordered — новые строки дописываются в конец btree, а id-tiebreaker в `sort=date` совпадает с порядком вставки. Требует **PostgreSQL 18+**: precheck `to_regprocedure('uuidv7()')` падает fail-fast на старом кластере (без частичных изменений). Идемпотентен (`SET DEFAULT` меняет только каталог). Revert требует расширения `uuid-ossp` + `CREATE EXTENSION` (см. шапку файла). |
| `sql/migrations/015_rekey_uuid_v7.sql` | **существующие БД** (2026-10-23): полный rekey всех существующих uuid-PK на свежие `uuidv7()` с каскадным обновлением всех FK-колонок (`user` ← `revoked_refresh_token.user_id`/`feature_flag_override.user_id`; `sermon`/`playlist`/`section` ← join-таблицы; `feature_flag` ← `feature_flag_override.flag_id`; листовые таблицы — собственный PK). Выполняется **одной транзакцией** (`BEGIN … COMMIT`): либо все id становятся v7, либо не меняется ничего. **In-place revert нет** — старые id отбрасываются по определению, откат = восстановление бэкапа, снятого непосредственно перед запуском. Осознанные потери: все пользователи перелогиниваются (JWT хранит старый id), клиентские кэши/deep-link со старыми id перестают резолвиться. Идемпотентен по-таблично (guard «нет v4-id → блок пропускается»), в конце — `ANALYZE`. Требует **PostgreSQL 18+** (precheck `to_regprocedure('uuidv7()')`). Применять при остановленном приложении: ACCESS EXCLUSIVE-локи и перезапись всех строк. |
| `sql/migrations/016_covers.sql` | **существующие БД** (2026-12-03): `CREATE TABLE IF NOT EXISTS covers` (обложки: `file_name` UNIQUE, nullable `primary_color`/`bottom_color`/`blurhash`, `created_at`) + `ADD COLUMN IF NOT EXISTS cover_id` на `sermon`/`playlist`; PK `PK_covers_id`, UNIQUE `UQ_covers_file_name`, FK `FK_sermon_cover_id`/`FK_playlist_cover_id` → `covers(id) ON DELETE SET NULL` (guard по `pg_constraint`), btree-индексы `idx_sermon_cover_id`/`idx_playlist_cover_id`. **Применять до деплоя тега**: код читает `cover_id`/`cover` в каждом ответе sermon/playlist. Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `DROP TABLE IF EXISTS covers` после `DROP COLUMN cover_id` (см. шапку файла). |
| `sql/migrations/017_add_cover_label.sql` | **существующие БД** (2026-12-03): `ALTER TABLE covers ADD COLUMN IF NOT EXISTS label character varying` — человекочитаемое название для поиска (OpenAPI 0.24.3). **Применять до деплоя тега**: код читает/возвращает `label` в каждом ответе обложки. Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE covers DROP COLUMN IF EXISTS label`. |
| `sql/migrations/018_add_cover_file_uploaded_at.sql` | **существующие БД** (2026-12-03): `ALTER TABLE covers ADD COLUMN IF NOT EXISTS file_uploaded_at timestamp with time zone` — дата загрузки файла в MinIO (`lastModified`) для сортировки `sortBy=uploadedAt` (OpenAPI 0.24.4). **Применять до деплоя тега**: модуль читает `file_uploaded_at` в каждом ответе и в `ORDER BY` сортировки по умолчанию. Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE covers DROP COLUMN IF EXISTS file_uploaded_at`. |
| `sql/migrations/019_add_cover_image_dimensions.sql` | **существующие БД** (2026-12-04): `ALTER TABLE covers ADD COLUMN IF NOT EXISTS image_width integer` + `image_height integer` — размеры оригинала для пиксель-стабильного placeholder'а (OpenAPI 0.24.6). **Применять до деплоя тега**: модуль селектит обе колонки в каждом ответе обложки. Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE covers DROP COLUMN IF EXISTS image_width; ... image_height`. |
| `sql/migrations/020_add_sermon_duration.sql` | **существующие БД** (2026-12-25): `ALTER TABLE sermon ADD COLUMN IF NOT EXISTS duration integer` — длительность аудиозаписи в секундах (nullable; заполняется бэкфиллом `npm run backfill-sermon-durations`). **Применять до деплоя тега**: модуль селектит `duration` в каждом ответе sermon. Идемпотентен (на fresh-bootstrap БД — no-op). Revert: `ALTER TABLE sermon DROP COLUMN IF EXISTS duration`. |
| `sql/migrations/021_create_preachers.sql` | **существующие БД** (2026-12-28): `CREATE TABLE IF NOT EXISTS preachers` (`id` uuid default `uuidv7()`, `name` `varchar(200)` NOT NULL без UNIQUE, nullable `avatar_cover_id`, `created_at`) и `sermon_preacher` (`sermon_id`, `preacher_id` — составной PK `PK_sermon_preacher`, **без суррогатного `id` и `position`**); FK `FK_preachers_avatar_cover_id` → `covers(id) ON DELETE SET NULL`, FK `FK_sermon_preacher_sermon`/`FK_sermon_preacher_preacher` → `ON DELETE CASCADE` (guard по `pg_constraint`), индекс `idx_sermon_preacher_preacher_id(preacher_id)`. **Применять до деплоя тега**: preacher-модуль читает обе таблицы, а ответы sermon/playlist/section — обязательное поле `preachers`. Идемпотентен (`CREATE TABLE IF NOT EXISTS` + guard по `pg_constraint` + `CREATE INDEX IF NOT EXISTS`; на fresh-bootstrap БД — no-op). После деплоя нужен бэкфилл `npm run backfill-preachers` (dry-run по умолчанию → `--apply`). Revert: `DROP TABLE IF EXISTS sermon_preacher; DROP TABLE IF EXISTS preachers;`. |
| `sql/migrations/022_playlist_aggregates.sql` | **существующие БД** (2026-12-28): `ALTER TABLE playlist ADD COLUMN IF NOT EXISTS duration_seconds integer` (NULL до пересчёта — all-or-nothing) и `CREATE TABLE IF NOT EXISTS playlist_preacher` (`playlist_id`, `preacher_id` — составной PK `PK_playlist_preacher`, **без суррогатного `id` и `position`**); FK `FK_playlist_preacher_playlist`/`FK_playlist_preacher_preacher` → `ON DELETE CASCADE` (guard по `pg_constraint`), индекс `idx_playlist_preacher_preacher_id(preacher_id)`. **Применять до деплоя тега**: колонку и join-таблицу читают все playlist/section/sermon ответы (спека 0.27.0). Идемпотентен (`ADD COLUMN IF NOT EXISTS` + `CREATE TABLE IF NOT EXISTS` + guard по `pg_constraint` + `CREATE INDEX IF NOT EXISTS`; на fresh-bootstrap БД — no-op). После деплоя нужен бэкфилл `npm run backfill-preachers` с пересчётом агрегатов. Revert: `DROP TABLE IF EXISTS playlist_preacher; ALTER TABLE playlist DROP COLUMN IF EXISTS duration_seconds;`. |

Команды применения (как DB-owner):

```bash
# свежая БД
psql -h <host> -U <user> -d <db> -f sql/bootstrap.sql

# существующие установки — поочерёдно
psql -h <host> -U <user> -d <db> -f sql/migrate-add-username.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/001_add_positions.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/002_add_user_roles.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/003_revoked_refresh_tokens.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/005_sermon_search_tsvector.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/006_playlist_search_tsvector.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/007_chapter_range.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/008_add_invidious_instances.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/009_feature_flags.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/010_feature_flag_override_created_at.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/011_add_token_version.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/012_rehash_plaintext_passwords.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/013_add_created_at.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/014_uuid_v7_defaults.sql
psql -h <host> -U <user> -d <db> -f sql/migrations/015_rekey_uuid_v7.sql
```

> ⚠️ **Миграция 011 должна быть применена к прод-БД ДО деплоя тега с этим кодом** (`synchronize: false`, код читает `token_version` на каждом аутентифицированном запросе). Без колонки все guarded-роуты будут падать с `500`.

> ⚠️ **Миграция 012 — тоже до деплоя**: с нового тега не-bcrypt-пароль не проходит логин. Неприменённая миграция не ломает приложение, но legacy-пользователи не смогут войти (fail-closed) и в логе появятся `Non-bcrypt credential hash encountered`. Если `pgcrypto` включить нельзя, используйте fallback из шапки миграции (неиспользуемый bcrypt-хэш + принудительный сброс паролей).

> ⚠️ **Миграция 013 — тоже до деплоя**: код сериализует `createdAt` в каждом ответе sermon/playlist; без колонки запросы упадут с `500`. После применения 013 запустите `npm run backfill-created-at` (dry-run), сверьте план и повторите с `--apply`, иначе все старые записи останутся с одинаковой датой применения миграции.

> ⚠️ **После миграции 016 нужен бэкфилл обложек**: таблица `covers` создаётся пустой, `cover_id` у всех строк NULL, поэтому старые карточки рисуются брендовым fallback-цветом. Запустите `npm run backfill-covers` (dry-run по умолчанию), сверьте план и повторите с `--apply` (см. [`modules/covers.md`](./modules/covers.md) → «Бэкфилл существующих обложек»).
>
> ⚠️ **После миграции 018 нужен бэкфилл дат загрузки**, иначе сортировка `sortBy=uploadedAt` ставит старые обложки в конец: `npm run backfill-covers -- --fill-upload-dates`, затем с `--apply` (см. [`modules/covers.md`](./modules/covers.md) → «Заполнение дат загрузки»).

> ⚠️ **После миграции 019 нужен бэкфилл размеров**, иначе клиент не получает аспект оригинала и использует layout по умолчанию: `npm run backfill-covers -- --fill-image-dimensions`, затем с `--apply` (см. [`modules/covers.md`](./modules/covers.md) → «Заполнение размеров изображения»).

> ⚠️ **После миграции 020 нужен бэкфилл длительностей**, иначе `duration` остаётся `null` у всех старых проповедей: `npm run backfill-sermon-durations` (dry-run по умолчанию), сверьте план и повторите с `--apply` (см. [`scripts.md`](./scripts.md) → «Скрипт бэкфилла длительностей»).

> ⚠️ **После миграций 021/022 и деплоя тега нужен бэкфилл проповедников с пересчётом агрегатов**, иначе связи `sermon_preacher`/`playlist_preacher` у существующих строк остаются пустыми, а `playlist.duration_seconds` — `null`: `npm run backfill-preachers` (dry-run по умолчанию), сверьте план и повторите с `--apply`. Сами миграции 021 и 022 должны быть применены **до деплоя тега**.

> ⚠️ **Миграция 014 требует PostgreSQL 18+.** На кластере старше 18 она останавливается на precheck с явной ошибкой и ничего не меняет — это осознанный fail-fast, а не fallback на `uuid_generate_v4()`. Сначала обновите PostgreSQL, затем примените 014. Fresh-bootstrap (`sql/bootstrap.sql`) также требует PostgreSQL 18+.

> ⚠️ **Миграция 015 меняет все существующие id, и SQL-отката у неё нет.** Перед запуском снимите и проверьте бэкап (`pg_dump`/снапшот) — это единственный путь восстановления; старые id уничтожаются. Остановите приложение: файл берёт ACCESS EXCLUSIVE-локи на все таблицы и переписывает все строки. После 015 пользователи залогинятся заново, а сохранённые старые id/deep-link перестанут работать. Порядок: 013 → 014 → 015 → `npm run backfill-created-at` → деплой.

> 💾 **Бэкапы.** Штатное резервное копирование выполняет контейнер `postgres-backup-local`: расписание задано внутри контейнера (ежедневный запуск около 04:30 UTC), отдельного systemd-таймера нет — в `systemctl list-timers` его не ищите. Ручные дампы, снятые перед rekey, лежат в `/slovo/postgres-backup/data/pre-rekey/` и **вне retention-свипа** контейнера: ротация их не удаляет, чистить нужно вручную после проверки восстановления.

> ⚠️ **Нет TypeORM migration runner и нет npm-скрипта миграций.** Применение — строго ручное через `psql`. Новые изменения схемы оформлять идемпотентным SQL-файлом и синхронно отражать в `bootstrap.sql`.

### 2026-08-18: локаль БД исправлена

Кластер PostgreSQL инициализирован с `lc_collate=C` / `lc_ctype=C` (env `POSTGRES_INITDB_ARGS` в `/slovo/postgres/env-postgres-server`). В результате `lower()` и `to_tsvector('russian')` не сворачивали регистр кириллицы — регистрозависимый поиск (см. [`db-search-runbook.md`](./db-search-runbook.md)).

**Фикс:** per-database пересоздание через `CREATE DATABASE slovo LC_COLLATE 'ru_RU.UTF-8' LC_CTYPE 'ru_RU.UTF-8' TEMPLATE template0` + `pg_restore` (без re-init всего кластера). Env-файл `POSTGRES_INITDB_ARGS` обновлён на `--lc-collate ru_RU.UTF-8 --lc-ctype ru_RU.UTF-8 --encoding UTF8` (бэкап: `env-postgres-server.bak-20260818`).

> **Текущее состояние:** дефолт кластера остаётся `C` (`lc_collate`/`lc_ctype` на уровне initdb не менялись), но **БД `slovo`** имеет `ru_RU.UTF-8` (per-database override). При полной re-init data-каталога (новый контейнер / `initdb`) будет создана БД с дефолтной C-локалью, если `POSTGRES_INITDB_ARGS` не указан. Env-файл обновлён, чтобы это предотвратить. Подробности выполнения — в [runbook](./db-search-runbook.md#статус-выполнения-2026-08-18).

## Связанные документы

- [README.md](./README.md) — индекс документации backend-репозитория
- [architecture.md](./architecture.md) — env, bootstrap
- [conventions.md](./conventions.md) — паттерны сущностей, SERIALIZABLE, SQL-миграции
- [modules/sermon.md](./modules/sermon.md) — сервис проповедей (поиск, normalize)
- [modules/section.md](./modules/section.md) — enums разделов, reorder
- [contracts/rest-api.md](./contracts/rest-api.md) — контракт, из которого генерируются типы
