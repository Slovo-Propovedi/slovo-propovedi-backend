# Технический долг

Реестр «срезанных углов» (TODO/hack/known-issues) и инцидентов. Запись добавляется в том же PR/коммите, что и код, к которому она относится (см. [`README.md`](./README.md), правило 3).

## 1. `GET /playlists` — тот же паттерн full-fetch + deep join

`src/playlist/playlist.service.ts` — `findAll` в режиме **полной выборки** (без `search`/`page`/`limit`, дефолт `date`/`desc`) грузит весь каталог через `findAndCount` с глубоким графом `PLAYLIST_RELATIONS` — тот же паттерн full-fetch + deep relation join, который приводил к OOM на `GET /sermons` (см. инцидент ниже). Пока каталог небольшой — терпимо, но до роста каталога нужен тот же рефакторинг, что и в `SermonService.findAll`: join-свободная страница + линейная сборка графа.

## 2. `GET /health` — no-op

`src/health/health.controller.ts` возвращает `{ status: 'ok' }` без единой проверки зависимостей (БД, MinIO). Во время инцидента 2026-08-16 это — слепое пятно мониторинга: health был «зелёным», пока приложение фактически не отвечало (OOM). Нужна реальная проверка живости.

## 3. `assembleSermonGraph` — torn-read окно между линейными запросами

`SermonService.assembleSermonGraph` собирает граф из нескольких последовательных SELECT-запросов без единого снимка (snapshot): конкурентный DELETE с FK-CASCADE между запросом 1 (join-ы страницы) и запросом 2 (плейлисты) даст висячий join и fail-fast 500 вместо устаревших данных. Окно — миллисекунды, трафик админ-масштаба, поэтому решение принято осознанно (fail-fast на пропавшем родителе вместо REPEATABLE READ-транзакции). Будущее средство — обернуть чтение графа в транзакцию с уровнем изоляции REPEATABLE READ.

## 4. `nestjs-zod` не заявляет peer-диапазон под актуальный `@nestjs/*` — scoped `overrides`

`nestjs-zod` в `peerDependencies` ограничивает `@nestjs/common` диапазоном `^10 || ^11` (`@nestjs/swagger` — `^7.4.2 || ^8.0.0 || ^11`), тогда как проект уже ушёл вперёд по мажору. Чтобы `npm install` не падал по peer-конфликту, в `package.json` добавлены **scoped `overrides`** (`"nestjs-zod": { "@nestjs/common": "$@nestjs/common", "@nestjs/swagger": "$@nestjs/swagger" }`) — точечный pin на уже установленные версии. Это **временный** workaround; выбран именно scoped `overrides`, а не `legacy-peer-deps` (последний ослабляет проверку peer-зависимостей глобально и маскирует реальные несовместимости). Удалить `overrides` (и эту запись), когда `nestjs-zod` выпустит peer-диапазон под актуальный мажор `@nestjs/*`.

## 5. Уязвимые транзитивные зависимости — `overrides` и ожидание апстрима

**`body-parser` / `multer` — закрыты через `overrides`.** `express` и `@nestjs/platform-express` тянут уязвимые `body-parser` (DoS на сжатом теле с хвостовыми байтами, GHSA-27r3-jxmh-p828 — доступен анонимно на любом JSON-маршруте) и `multer` (DoS при асинхронном `fileFilter`, GHSA-q7qp-rjg7-q26m). В `package.json` добавлены `overrides` для `body-parser` и `multer` на исправленные версии (без смены мажора, совместимы). Удалить оба override (и этот абзац), когда `express`/`@nestjs/platform-express` сами потребуют исправленные версии: `npm audit --omit=dev` без override не должен показывать эти пакеты.

**Транзитивные пакеты `minio` — ждать апстрим.** `npm audit` показывает уязвимости в `stream-json` (`<=3.5.0`), `query-string` (`5–9.4.1`) и `decode-uri-component` (`<=0.5.0`), приходящих через `minio@8.0.7` (это последняя версия пакета). Исправления существуют только в мажорах, которые сделали пакеты ESM-only (`query-string@9`, `stream-json@3`, `decode-uri-component@0.5.1`), а `minio` — CommonJS и грузит их через `require`: `overrides` сломают загрузку модуля (`ERR_REQUIRE_ESM`). Уязвимый код **недостижим** из приложения: из `query-string` `minio` вызывает только `stringify` (уязвимости — в `parse`/декодировании), а `stream-json` используется лишь в `listenBucketNotification`, который проект не вызывает. `fast-xml-parser` в этой же цепочке уже поднят до `5.12.1` через `npm audit fix` (semver-совместимо). Форсировать мажоры через `overrides` на рантайм-пути загрузок без интеграционных тестов против живого MinIO — риск выше пользы. Удалить этот абзац, когда `minio` обновит транзитивные зависимости.

**Dev-only цепочка `jest` (`test-exclude` → `glob`/`minimatch`) — принятый риск.** `npm audit` показывает moderate в `@jest/transform` → `babel-plugin-istanbul` → `test-exclude@7` → `glob@10`/`minimatch@9`. Исправление npm видит только как `npm audit fix --force` (откат `jest` до `30.4.2`, breaking) или как форс-мажор `glob@14`/`minimatch@11` в `overrides` внутри чужой цепочки. Это ReDoS на glob-паттернах, а паттерны задаёт конфиг репозитория, не пользовательский ввод; пакет целиком dev-only и в рантайм-образ не попадает. Удалить абзац, когда `jest` обновит `babel-plugin-istanbul`/`test-exclude`.

## Инцидент 2026-08-16: OOM на `GET /sermons`

При ~420 проповедях `GET /sermons` без `take` через прежний 8-уровневый `leftJoinAndSelect` давал декартово размножение строк и OOM-убивал контейнер (256 МБ). Исправлено в `SermonService.findAll` переходом на join-свободную страницу + `assembleSermonGraph` (см. [`modules/sermon.md`](./modules/sermon.md)). `GET /playlists` (долг №1) остаётся уязвим по той же причине.

## Артефакты инцидента 2026-08-18: cleanup выполнен (2026-08-18)

См. [`db-search-runbook.md` — Статус выполнения](./db-search-runbook.md#статус-выполнения-2026-08-18).

| Артефакт | Статус |
|----------|--------|
| Docker-volume `slovo-pgdata-utf8` (orphaned blue-green) | Удалён |
| `/root/slovo_prod_20260818.dump` (pre-fix C-locale БД) | Удалён (перед удалением снят свежий верифицированный бэкап) |
| `/slovo/postgres/env-postgres-server.bak-20260818` | Удалён |

Свежий бэкап healthy-БД: `/root/slovo_prod_20260818-postfix.dump` (153 121 байт, 7 TABLE DATA по `pg_restore --list`). Текущая точка восстановления; обновлять при существенных изменениях данных.
