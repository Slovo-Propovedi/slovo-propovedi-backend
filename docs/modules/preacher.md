# Модуль `preacher` — проповедники

Справочник проповедников: CRUD и поиск по ФИО для каталога админки и подсказок при наборе. Связи с проповедями и плейлистами — N:M через join-таблицы `sermon_preacher` и `playlist_preacher` (без порядка следования).

**Слой:** backend (module `preacher`)
**Статус:** актуально

## Эндпоинты

| Метод / путь | Guard | Query/Body/Param | DTO ответа | Метод сервиса |
|---------------|-------|------------------|------------|----------------|
| `POST /preachers` | ✅ `AuthGuard` + `RolesGuard` (admin, moderator) | body `CreatePreacherDto` | `PreacherResponseDto` | `create` |
| `GET /preachers` | публичный | query `FindAllPreachersQueryDto` | `AllPreachersResponseDto` | `findAll(search?)` |
| `GET /preachers/:id` | публичный | param `IdParamDto` | `PreacherResponseDto` | `findOne` |
| `GET /preachers/:id/sermons` | публичный | param `IdParamDto` + query `FindSermonsQueryDto` | `AllPreacherSermonsResponseDto` | `findSermons` |
| `PATCH /preachers/:id` | ✅ `AuthGuard` + `RolesGuard` (admin, moderator) | param `IdParamDto` + body `UpdatePreacherDto` | `StatusPreacherResponseDto` | `update` |
| `DELETE /preachers/:id` | ✅ `AuthGuard` + `RolesGuard` (admin, moderator) | param `IdParamDto` | `StatusPreacherResponseDto` | `remove` |

`@Controller('preachers')` (`src/preacher/preacher.controller.ts`). Статические сегменты не заведены, поэтому `@Get()` объявлен раньше `@Get(':id')`; вложенный роут `@Get(':id/sermons')` объявлен после `@Get(':id')`. Проекция проповедника (`{ id, name, avatar }`) вынесена в общий маппер `src/preacher/preacher.mapper.ts`: `toPreacherResponse(preacher, buildFileUrl)` и `distinctPreachers(joins, buildFileUrl)` (дедупликация по `id`, сортировка `name ASC`, затем `id ASC`) — им пользуются проекции `preachers` в модулях `sermon` / `playlist` / `section`, а также подсказки `preachers` в `GET /sermons/distinct-values` (там — весь каталог, `name ASC, id ASC`).

## Сущности

### `PreacherEntity` — таблица `preachers`

`src/preacher/entities/preacher.entity.ts` (DDL — [`sql/migrations/021_create_preachers.sql`](../../sql/migrations/021_create_preachers.sql), зеркало в `sql/bootstrap.sql`).

| Поле | Колонка | Тип | Примечание |
|------|---------|-----|------------|
| `id` | `id` | uuid | PK (`PK_preachers_id`), default `uuidv7()` в БД — приложение id не генерирует |
| `name` | `name` | varchar(200) | NOT NULL; **не UNIQUE** — однофамильцы допускаются |
| `coverId` / `cover` | `avatar_cover_id` / relation | uuid | nullable, FK → `covers(id)` `ON DELETE SET NULL` (`FK_preachers_avatar_cover_id`); в ответе проецируется в `avatar` (`cover.fileUrl ?? null`) |
| `createdAt` | `created_at` | timestamptz | NOT NULL, default `now()` (`@CreateDateColumn`) |

В БД хранится только FK `avatar_cover_id` — колонки `avatar` нет; URL аватарки строится при ответе через `MinioService.buildFileUrl` и `toNullableCoverResponse` (`src/covers/cover.mapper.ts`).

### `SermonPreacherJoinEntity` — таблица `sermon_preacher`

`src/preacher/entities/sermon-preacher-join.entity.ts` (миграция [`021_create_preachers.sql`](../../sql/migrations/021_create_preachers.sql)).

| Поле | Колонка | Примечание |
|------|---------|------------|
| `sermonId` | `sermon_id` | `@PrimaryColumn`, первая часть составного PK `PK_sermon_preacher (sermon_id, preacher_id)`; FK → `sermon(id)` `ON DELETE CASCADE` (`FK_sermon_preacher_sermon`) |
| `preacherId` | `preacher_id` | `@PrimaryColumn`, вторая часть составного PK; FK → `preachers(id)` `ON DELETE CASCADE` (`FK_sermon_preacher_preacher`), индекс `idx_sermon_preacher_preacher_id` |

Составной PK (`@PrimaryColumn` на обеих колонках), **без суррогатного `id` и без `position`** — порядок проповедников у проповеди не моделируется. Инверсная сторона — `SermonEntity.preacherJoins` (`@OneToMany`, без `cascade`: связи расвязывает `ON DELETE CASCADE` на уровне БД).

### `PlaylistPreacherJoinEntity` — таблица `playlist_preacher`

`src/preacher/entities/playlist-preacher-join.entity.ts` (миграция [`022_playlist_aggregates.sql`](../../sql/migrations/022_playlist_aggregates.sql)).

| Поле | Колонка | Примечание |
|------|---------|------------|
| `playlistId` | `playlist_id` | `@PrimaryColumn`, первая часть составного PK `PK_playlist_preacher (playlist_id, preacher_id)`; FK → `playlist(id)` `ON DELETE CASCADE` (`FK_playlist_preacher_playlist`) |
| `preacherId` | `preacher_id` | `@PrimaryColumn`, вторая часть составного PK; FK → `preachers(id)` `ON DELETE CASCADE` (`FK_playlist_preacher_preacher`), индекс `idx_playlist_preacher_preacher_id` |

Та же мотивация, что у `sermon_preacher`: составной PK без суррогатного `id`/`position`. Инверсная сторона — `PlaylistEntity.preacherJoins` (`@OneToMany`, без `cascade`). В `PlaylistEntity` также добавлена колонка `durationSeconds` (`duration_seconds integer NULL`, миграция 022) — хранимый суммарный агрегат проповедей плейлиста.

## `findAll` — список и поиск

`findAll(search?)` (`src/preacher/preacher.service.ts`):

- QueryBuilder `preacher` с `leftJoinAndSelect('preacher.cover', 'cover')` (однозначная связь — строки не размножаются).
- `search` нормализуется на границе: `trim()`; пустая/пробельная строка фильтр не включает. Сравнение — регистронезависимое `preacher.name ILIKE :pattern ESCAPE '!'` с экранированием метасимволов LIKE (`!`, `%`, `_`) — пользовательский ввод матчится буквально.
- Порядок детерминированный: `ORDER BY preacher.name ASC, preacher.id ASC`.
- `getManyAndCount()` → `{ preachers, count }`, где `preachers` — проекции `{ id, name, avatar }`.

## `findSermons` — проповеди проповедника

`findSermons(id, query)` (`src/preacher/preacher.service.ts`) — публичный список проповедей проповедника:

- Сначала проверяет существование проповедника через `findOne(id)` (та же проекция с `cover`); отсутствие → `NotFoundException('Preacher with id "<id>" not found')`.
- Делегирует пагинацию в `SermonService.findAllByPreacher(id, query)` (`src/sermon/sermon.service.ts`; `PreacherModule` импортирует `SermonModule`). Форма ответа — `{ sermons, count, nextCursor }`, DTO ответа — собственный `AllPreacherSermonsResponseDto` (`src/preacher/dto/all-preacher-sermons-response.dto.ts`) над схемой `PreacherControllerFindSermonsResponse`.
- Пагинация — как у `GET /sermons`:
  - **offset** (`page`/`limit`, либо без параметров): `page ?? 1`, `limit ?? 100` (`DEFAULT_PAGE_LIMIT`), сортировка `createdAt DESC, id DESC`; фильтр через `innerJoin sermon.preacherJoins WHERE preacherId = :preacherId`; страница id (`DISTINCT`), затем граф `assembleSermonGraph` с восстановлением порядка; `count` — общее число проповедей проповедника, `nextCursor: null`.
  - **keyset** (`take` + `cursor`): тот же составной курсор `{ createdAt, id }` (base64 JSON, миллисекундная точность `date_trunc('milliseconds', sermon.created_at)`), `take + 1` строк для определения следующей страницы; `count: null`, `nextCursor` — курсор следующей страницы или `null`.
- `page`/`limit` взаимоисключительны с `take`/`cursor` — правило `superRefine` в `FindSermonsQueryDto` (одновременное использование → `400`); `sort`/`order` у эндпоинта нет (порядок фиксирован — дата DESC).

## `findOne`, `create`, `update`, `remove`

- **`findOne(id)`** — `findOne({ where: { id }, relations: { cover: true } })`; при отсутствии записи — `NotFoundException('Preacher with id "<id>" not found')`. Проекция `{ id, name, avatar }`, `avatar = cover?.fileUrl ?? null` (URL строится через `MinioService.buildFileUrl`).
- **`create(dto)`** — если `coverId` задан (uuid), `CoversService.assertExists(coverId)` (несуществующая обложка → `404`); затем `create({ name, coverId: dto.coverId ?? null })` + `save`, после чего запись перечитывается через `findOne` (проекция с аватаром).
- **`update(id, dto)`** — сначала запись ищется по `id` (`404`, если нет). `name !== undefined` → обновляется; `coverId !== undefined`: uuid валидируется `assertExists`, `null` снимает аватар, отсутствие ключа (`undefined`) поле не трогает. Изменения сохраняются через `save`; ответ `{ status: 'success' }`.
- **`remove(id)`** — запись ищется по `id` (`404`, если нет), затем в **SERIALIZABLE-транзакции**: до удаления собираются затронутые плейлисты (`SELECT DISTINCT ps."playlistId" FROM playlist_sermons_sermon ps JOIN sermon_preacher sp ON sp.sermon_id = ps."sermonId" WHERE sp.preacher_id = $1`), выполняется `delete(id)` проповедника, и при непустом списке — `PlaylistAggregatesService.recalculatePlaylistAggregates(manager, playlistIds)` в той же транзакции (удаление каскадом чистит `sermon_preacher`, поэтому наборы проповедников затронутых плейлистов меняются; пустой список → просто delete без пересчёта). FK `ON DELETE CASCADE` расвязывает `sermon_preacher` и `playlist_preacher`; проповеди и плейлисты не удаляются, поле `artist` у проповедей **не меняется**. Запись обложки и файл в MinIO **не удаляются** (аватар просто перестаёт ссылаться на проповедника; `ON DELETE SET NULL` сработает только при удалении самой обложки). Ответ `{ status: 'success' }`. `PreacherModule` импортирует leaf-модуль `PlaylistAggregatesModule`.

## DTO

| Файл | Схема |
|------|-------|
| `src/preacher/dto/create-preacher.dto.ts` | `PreacherControllerCreateBody` — `name` (≤ 200), `coverId` uuid/nullish |
| `src/preacher/dto/update-preacher.dto.ts` | `PreacherControllerUpdateBody` — `name?`, `coverId?` uuid/nullish |
| `src/preacher/dto/find-all-preachers-query.dto.ts` | `PreacherControllerFindAllQueryParams` + `.extend({ search: z.string().trim().min(1).max(200).optional() })` |
| `src/preacher/dto/find-sermons-query.dto.ts` | `PreacherControllerFindSermonsQueryParams` + `.extend({ take/page/limit: z.coerce.number()..., cursor: z.string().min(1).optional() })` + `.superRefine(...)` — взаимоисключение `page`/`limit` с `take`/`cursor` |
| `src/preacher/dto/preacher-response.dto.ts` | `PreacherControllerCreateResponse` — используется для `create` и `findOne` |
| `src/preacher/dto/all-preachers-response.dto.ts` | `PreacherControllerFindAllResponse` — `{ preachers, count }` |
| `src/preacher/dto/all-preacher-sermons-response.dto.ts` | `PreacherControllerFindSermonsResponse` — ответ `GET /preachers/:id/sermons` |
| `src/preacher/dto/status-preacher-response.dto.ts` | `PreacherControllerUpdateResponse` — используется для `update` и `remove` (`RemoveResponse` той же формы) |

Param `:id` валидируется общим `IdParamDto` (`src/shared/dto/id-param.dto.ts`). Схемы — строгие (`zod.strictObject`: неизвестные ключи отклоняются); DTO — тонкие обёртки `createZodDto` над сгенерированными схемами `src/generated/index.ts` (именованных `PreacherEntity`/`PreacherHint` орваловских экспортов нет — всё инлайн в `PreacherController*`).

## Связанные документы

- [README.md](./README.md) — индекс модулей
- [sermon.md](./sermon.md) — проповеди (инверсная связь `preacherJoins`)
- [playlist.md](./playlist.md) — плейлисты (инверсная связь `preacherJoins`, `duration_seconds`)
- [covers.md](./covers.md) — обложка-аватар (`avatar_cover_id`)
- [minio.md](./minio.md) — `buildFileUrl`
- [shared.md](./shared.md) — `IdParamDto`
- [../db.md](../db.md) — сущности и связи (`preachers`, `sermon_preacher`, `playlist_preacher`)
- [../contracts/rest-api.md](../contracts/rest-api.md) — контракт `PreacherController*`
