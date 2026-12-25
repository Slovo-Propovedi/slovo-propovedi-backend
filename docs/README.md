# docs — Документация backend-репозитория (NestJS API)

Здесь — документация backend-репозитория «Слово.Проповеди» (`slovo-propovedi-backend`): **NestJS + TypeORM + PostgreSQL + MinIO**. Она живёт co-located с кодом (в `docs/`). Здесь фиксируется «почему» и «где что живёт»: bootstrap, валидация, схемы БД, соглашения и каждый модуль. Машино-проверяемые правила (eslint, prettier, Jest, строгий TypeScript) не дублируются — они настроены и обоснованы в [`architecture.md`](./architecture.md).

**Слой:** backend (NestJS API)
**Статус:** актуально

## Как устроен раздел

| Файл | Назначение |
|------|------------|
| [`architecture.md`](./architecture.md) | Bootstrap (`main.ts`), CORS-allow-list, глобальный Zod-пайп, Swagger UI на рантайме, env, как запускать/тестировать |
| [`conventions.md`](./conventions.md) | Соглашения: nestjs-zod, extend/override DTO, сущности, SERIALIZABLE, OpenAPI-first codegen, ручные SQL-миграции |
| [`decisions.md`](./decisions.md) | Принятые решения по зависимостям и стеку (почему `sharp` + `blurhash` для обложек) |
| [`db.md`](./db.md) | TypeORM-конфиг, карта сущностей и связей, ASCII ER-диаграмма, ручные SQL-миграции |
| [`validation-pipeline.md`](./validation-pipeline.md) | Конвейер валидации: OpenAPI-first workflow, слои валидации (Zod-пайп / `@ZodResponse`), CI-freshness check |
| [`debt.md`](./debt.md) | Реестр технического долга и инцидентов (срезанные углы, known-issues) |
| [`scripts.md`](./scripts.md) | CLI-скрипты: bulk-загрузка mp3-проповедей в API (`npm run upload-sermons`), бэкфилл `created_at` (`npm run backfill-created-at`), бэкфилл длительностей (`npm run backfill-sermon-durations`), бэкфилл обложек (`npm run backfill-covers`), кодогенерация |
| [`modules/README.md`](./modules/README.md) | Индекс модулей: module → endpoints → entity → doc |
| [`modules/app.md`](./modules/app.md) | Файловое хранилище: `POST/GET /files`, orphans, `DELETE /files/:fileName` |
| [`modules/health.md`](./modules/health.md) | `GET /health` → `{ status: 'ok' }` |
| [`modules/auth.md`](./modules/auth.md) | login/refresh/logout/profile, JWT-токены, denylist, bcrypt, `AuthGuard` |
| [`modules/users.md`](./modules/users.md) | Сущность `user`, `UsersService`, `UsersController` (CRUD + смена пароля) |
| [`modules/sermon.md`](./modules/sermon.md) | CRUD проповедей, поиск, keyset-пагинация |
| [`modules/playlist.md`](./modules/playlist.md) | CRUD плейлистов, bulk-replace, reorder |
| [`modules/section.md`](./modules/section.md) | CRUD разделов, enums, reorder |
| [`modules/minio.md`](./modules/minio.md) | MinIO-клиент, bucket `files`, public-read, статические URL |
| [`modules/covers.md`](./modules/covers.md) | Обложки: серверные цвета (нижняя полоса + всё изображение), BlurHash, `/covers` |
| [`modules/shared.md`](./modules/shared.md) | Общие DTO и сгенерированный `generated/index.ts` |

> ✅ Внешний контракт REST API и конвейер кодогенерации описаны в [`contracts/rest-api.md`](./contracts/rest-api.md). Здесь — реализация backend; спецификация и сгенерированные схемы — там.

## ЖЁСТКИЕ правила для агентов

1. **Перед реализацией** фичи/фикса прочитай соответствующий документ `docs/`:
   - модуль (auth/sermon/playlist/section/...) → `modules/<модуль>.md`;
   - схема БД/сущности → `db.md`;
   - общие принципы → `architecture.md` и `conventions.md`.
   Отсутствует документ? Прочитай код и создай/дополни документ (правило 4).
2. **При изменении кода** обнови затронутые `docs/**` **в том же PR/коммите**. Изменение кода без обновления документации — неполное.
3. **Срезанный угол** (TODO, hack) → запись в отдельный документ технического долга [`debt.md`](./debt.md) в том же PR.
4. **Сгенерированный код** (`src/generated/index.ts`) — **не редактировать руками**; правится только через регенерацию (`npm run gen:schemas`). Ручная правка — нарушение конвенции (см. [`conventions.md`](./conventions.md)).
5. **DDL — только через SQL-файлы** (`sql/bootstrap.sql` + ручные миграции). `synchronize: false` в TypeORM; схему через ORM-миграции не менять (см. [`db.md`](./db.md)).
6. **Версии пакетов в документации не пиним** — они устаревают. Где версия существенна, указывай минимальную границу (голый мажор вроде `typescript@6` или «не выше/не ниже мажора X»). Исключения — исторические якоря: версии OpenAPI-спецификации, релизные теги, хеши коммитов.

## Файлы и папки

Раскладка `src/` (подробно — [`architecture.md`](./architecture.md) и [`db.md`](./db.md)):

| Путь (от корня репозитория) | Назначение |
|----------------------|------------|
| `src/main.ts` | Bootstrap: CORS, `createZodValidationPipe(strict)`, MinIO bucket, Swagger UI, порт 3000 |
| `src/app.module.ts` | Корневой модуль: регистрирует все модули + глобальные `ZodSerializerInterceptor` и `ThrottlerGuard` |
| `src/app.controller.ts` | `POST/GET /files`, `GET /files/orphans`, `POST /files/orphans/cleanup`, `GET /files/:fileName`, `DELETE /files/:fileName` |
| `src/db/typeorm.module.ts` | Подключение к PostgreSQL (конфиг, `synchronize: false`, PgBouncer) |
| `src/auth/` | `AuthGuard`, auth-контроллер, DTO |
| `src/users/` | Сущность `user`, `UsersService`, `UsersController` (CRUD + смена пароля) |
| `src/sermon/` | Проповеди: сущность, контроллер, сервис, DTO |
| `src/playlist/` | Плейлисты: сущности, контроллер, сервис, DTO |
| `src/section/` | Разделы: сущности, контроллер, сервис, DTO |
| `src/minio/` | Обёртка над объектным хранилищем (data-plane клиент) |
| `src/health/` | `GET /health` |
| `src/shared/dto/` | Общие DTO (`IdParamDto`, `FileNameParamDto`) |
| `src/generated/index.ts` | Сгенерированные Orval zod-схемы (не редактировать) |
| `sql/bootstrap.sql` | DDL свежей БД (замена `synchronize`) |
| `sql/migrate-add-username.sql` | Ручная миграция: колонка `username` |
| `sql/migrations/001_add_positions.sql` | Ручная миграция: `position` + суррогатный PK join-таблиц |
| `orval.config.mjs` | Конфиг кодогенерации (вход — внешняя OpenAPI-спецификация) |
| `scripts/gen-schemas.mjs` | Программный запуск Orval + prettier |
| `scripts/upload-sermons.mjs` | Bulk-загрузка папки mp3-проповедей в API как плейлиста (см. [`scripts.md`](./scripts.md)) |
| `scripts/backfill-created-at.mjs` | Бэкфилл `sermon.created_at`/`playlist.created_at` по mtime объектов MinIO после миграции 013 (dry-run по умолчанию; см. [`scripts.md`](./scripts.md)) |
| `scripts/backfill-sermon-durations.mjs` | Бэкфилл `sermon.duration` (секунды) по заголовкам аудиофайлов в MinIO после миграции 020 (dry-run по умолчанию; см. [`scripts.md`](./scripts.md)) |
| `src/scripts/backfill-covers.ts` | Бэкфилл обложек: цвета + BlurHash для существующих artwork и `cover_id` (dry-run по умолчанию; сборка → `dist/scripts/backfill-covers.js`, см. [`scripts.md`](./scripts.md)) |
| `scripts/vps-deploy.sh` | Деплой на VPS: проверка playbook-инфры, сборка Docker-образа, рестарт systemd-юнита, пост-деплойная очистка (см. [`architecture.md`](./architecture.md)) |

## Связанные документы

- [./architecture.md](./architecture.md) — bootstrap, стек, env
- [./conventions.md](./conventions.md) — OpenAPI-first workflow, git, DoD
- [./debt.md](./debt.md) — технический долг, инциденты
- [./contracts/rest-api.md](./contracts/rest-api.md) — внешний REST-контракт и конвейер кодогенерации
- [./modules/sermon.md](./modules/sermon.md) — домен sermons
- [./modules/playlist.md](./modules/playlist.md) — домен playlists
- Фронтенд-админка — отдельный репозиторий `slovo-propovedi-admin`
