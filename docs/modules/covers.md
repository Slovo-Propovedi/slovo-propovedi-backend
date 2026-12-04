# Модуль `covers` — обложки с серверными цветами и BlurHash

Серверная запись обложки: картинка из bucket `files` плюс вычисленные из неё
основной цвет, цвет нижней полосы и BlurHash. Значения считаются **только на
бэкенде** — один канонический алгоритм для всех платформ; клиенты больше не
вычисляют цвета сами.

**Слой:** backend (module `covers`)
**Статус:** актуально

## Зачем сервер считает цвета

Мобильное приложение и админка показывают фон/градиент карточки по цвету нижней
полосы обложки. Раньше каждая платформа считала его своим движком, и оттенки
расходились. Теперь цвет и BlurHash считает бэкенд из уже загруженной картинки и
отдаёт готовые значения в `CoverDto` — цвета одинаковы на всех клиентах, а
клиенту остаётся только отрисовать.

## Таблица `covers`

`src/covers/entities/cover.entity.ts`.

| Колонка | Тип | Ограничения |
|---------|-----|-------------|
| `id` | uuid | PK, default `uuidv7()` |
| `file_name` | varchar | NOT NULL, **UNIQUE** — имя объекта в bucket `files` |
| `label` | varchar | nullable — человекочитаемое название обложки для поиска; `file_name` не меняется |
| `primary_color` | varchar | nullable, `#RRGGBB` |
| `bottom_color` | varchar | nullable, `#RRGGBB` |
| `blurhash` | varchar | nullable |
| `file_uploaded_at` | timestamptz | nullable — дата загрузки файла в MinIO (`lastModified`); известна после create/PATCH и бэкфилла, иначе `NULL` |
| `image_width` | integer | nullable — ширина **оригинального** изображения в пикселях; известна после create/PATCH и бэкфилла размеров, иначе `NULL` |
| `image_height` | integer | nullable — высота **оригинального** изображения в пикселях; та же семантика, что у `image_width` |
| `created_at` | timestamptz | NOT NULL, default `now()` |

Одна картинка — одна запись обложки (`file_name` UNIQUE), поэтому
`POST /covers` идемпотентен по `fileName`. Цвета/blurhash nullable: строка может
существовать до вычисления, а `PATCH` умеет сбрасывать цвет в `null`. `label` —
необязательное название (до 100 символов, обрезается по краям): задаётся при
создании, меняется и сбрасывается (`null`) через `PATCH`; оно используется
только для поиска и никогда не заменяет `file_name`. Колонка добавляется
миграцией `017_add_cover_label.sql`. `file_uploaded_at` — время загрузки самого
изображения (`statObject().lastModified`), а не время создания записи
(`created_at`); заполняется при `POST /covers`, при `PATCH` со сменой `fileName`
и бэкфиллом, колонка добавляется миграцией
`018_add_cover_file_uploaded_at.sql` (см. ниже).

`image_width` / `image_height` — размеры **оригинального** изображения (не
превью `thumbs/<uuid>.webp`, которое ужимается до 640 px). Клиент декодирует
placeholder из `blurhash` ровно в этом соотношении сторон и выводит его через
`contentFit: cover` с центрированием, поэтому заглушка пиксель-в-пиксель совпадает
с реальной обложкой и карточка не «прыгает» после загрузки картинки. Колонки
nullable: существующие строки заполняет бэкфилл размеров, а прочитать заголовок
может только оригинал. Заполняются при `POST /covers`, при `PATCH` со сменой
`fileName` и бэкфиллом; колонки добавляются миграцией
`019_add_cover_image_dimensions.sql` (см. ниже).

`SermonEntity` и `PlaylistEntity` получили nullable `cover_id` (FK →
`covers(id)`, `ON DELETE SET NULL`) и связь `@ManyToOne cover`.

## Алгоритм (канонический для всех платформ)

`src/covers/cover-analysis.ts`. Порядок:

1. **Источник картинки.** `MinioService.readThumbnailOrOriginal(fileName)` читает
   превью `thumbs/<uuid>.webp`; если превью нет — оригинал. `file_name` обязан
   быть изображением (`.jpeg/.jpg/.png/.webp`), иначе `400`. Размеры при этом
   читаются **отдельно из оригинала** (`readOriginal` + `sharp().metadata()`), иначе
   они были бы размерами превью; EXIF-ориентации 5–8 меняют стороны местами, чтобы
   отдавать размеры отображаемой картинки.
2. **Декодирование.** `sharp().rotate().ensureAlpha().raw()` → RGBA-пиксели.
3. **`bottomColor` — доминанта нижней полосы.** Берутся последние
   `BOTTOM_STRIP_HEIGHT = 10` **исходных** строк изображения (не уменьшенной
   копии): именно этот срез клиенты рисуют фоном/градиентом карточки.
4. **`primaryColor` — доминанта всего изображения.** Картинка уменьшается до
   `ANALYSIS_MAX_SIDE = 64` px по длинной стороне (пропорции сохраняются), затем
   считается доминанта по всем пикселям.
5. **Квантование и доли площади.** Каждый канал ужимается до 4 старших бит
   (`16` уровней на канал); пиксели складываются в бакеты по
   `(r>>4, g>>4, b>>4)`, для каждого бакета копятся количество и суммы каналов.
   Побеждает бакет с **наибольшей площадью**; его цвет — среднее по пикселям
   бакета, округлённое до `#RRGGBB`. Ширина бакета поглощает потери WebP/JPEG,
   поэтому брендовый цвет переживает сжатие.
6. **Правило бренда.** Брендовый hex — общая константа
   `BRAND_COLOR = '#f16031'` (`src/shared/brand.ts`). Если брендовый бакет
   занимает **больше половины** области — возвращается ровно `BRAND_COLOR`.
   Если бренд присутствует, но `≤ 50%` — побеждает самый представленный
   **не-брендовый** цвет, чтобы брендовый акцент не перекрашивал карточку с
   другим доминирующим цветом.
7. **BlurHash.** `encode()` из npm-пакета `blurhash` (чистый JS-энкодер) по
   RGBA-сэмплу `BLURHASH_SAMPLE_SIDE = 32` px. Компоненты — из запроса
   (`blurhashComponents`), по умолчанию **3×2**: заглушка должна быть мягкой,
   размытой, а не чётким превью; клиент может передать более детальные
   компоненты. Флаг `blurhashComponents.linear` (по умолчанию `true`) включает
   линейную интерполяцию; `false` усредняет цвета в gamma-пространстве sRGB.

## Эндпоинты

`CoversController` (`src/covers/covers.controller.ts`).

| Эндпоинт | Guard | Назначение |
|----------|-------|------------|
| `GET /covers` | публичный | страница списка: `query` — поиск по `label`/`fileName` (регистронезависимое частичное совпадение), `sortBy` — `name`/`uploadedAt`/`id` (по умолчанию `uploadedAt`), `order` — `asc`/`desc` (переопределяет направление по умолчанию), `limit` (1..100, default 30), `offset` (≥ 0, default 0). Ответ — `{ items, total, limit, offset }`, `total` — число обложек с учётом `query` |
| `POST /covers` | `AuthGuard` + `RolesGuard` (admin, moderator) | создать обложку: сразу считает и **сохраняет** цвета + blurhash; необязательный `label`. `201` — создана, `200` — запись с таким `fileName` уже есть (возвращается существующая) |
| `GET /covers/by-file/{fileName}` | публичный | обложка по имени объекта в bucket `files`; `404`, если обложка для файла не создана |
| `GET /covers/{id}` | публичный | обложка по id; `404`, если нет |
| `POST /covers/{id}/recalculate` | `AuthGuard` + `RolesGuard` (admin, moderator) | пересчитать цвета + blurhash и вернуть результат **без сохранения**; тело может нести `blurhashComponents` (`x`, `y`, `linear`) |
| `PATCH /covers/{id}` | `AuthGuard` + `RolesGuard` (admin, moderator) | сохранить цвета и BlurHash (`primaryColor`/`bottomColor`/`blurhash`), название (`label`, `null` сбрасывает) и/или заменить изображение (`fileName`); `null` сбрасывает цвет, отсутствующий ключ не меняет. `blurhash` принимается как base83-строка 6..90 символов |

`POST /covers` идемпотентен: повторный вызов для того же `fileName` не создаёт
дубликат и не пересчитывает значения — возвращает уже сохранённую запись
(`200`). Гонка двух одновременных create разрешается UNIQUE-индексом на
`file_name`: проигравший возвращает строку победителя.

`POST /covers/{id}/recalculate` ничего не пишет: клиент показывает превью и
сохраняет принятые цвета вместе с `blurhash` одним `PATCH /covers/{id}`.
Отсутствующий в PATCH `blurhash` оставляет сохранённое значение; `null` для
цвета по-прежнему сбрасывает цвет.

`GET /covers` — страница списка для бесконечной прокрутки: `limit` (1..100,
default 30), `offset` (≥ 0, default 0), необязательные `query`, `sortBy` и
`order`.
Поиск регистронезависимый и частичный (`ILIKE`) сразу по `label` **и**
`fileName`; `%`/`_` из введённой строки экранируются и ищутся буквально, пустой
`query` возвращает полный список. Фильтрация применяется **до** пагинации,
поэтому `total` отражает число обложек с учётом `query`.

Сортировка (`sortBy` + необязательный `order`): у каждой опции есть
направление по умолчанию (`name` — asc, `uploadedAt` — desc, `id` — desc);
`order` (`asc`/`desc`) переопределяет его. Тайбрейкер по `id` идёт в том же
направлении, что и основное поле (asc → `id ASC`, desc → `id DESC`), чтобы
offset-страницы не дублировали и не пропускали записи при любом направлении.
Для `uploadedAt` строки с неизвестной датой остаются в конце (`NULLS LAST`)
при обоих направлениях:

| `sortBy` | По умолчанию | `order=asc` | `order=desc` |
|----------|--------------|-------------|--------------|
| `uploadedAt` (по умолчанию) | desc | `file_uploaded_at ASC NULLS LAST, id ASC` | `file_uploaded_at DESC NULLS LAST, id DESC` |
| `name` | asc | `LOWER(COALESCE(label, file_name)) ASC, id ASC` | `LOWER(COALESCE(label, file_name)) DESC, id DESC` |
| `id` | desc | `id ASC` | `id DESC` |

`CoverDto` отдаёт `fileUploadedAt` (`null`, пока дата неизвестна) и
`imageWidth`/`imageHeight` (`null` до бэкфилла размеров) рядом с `createdAt`
(время создания записи; сортировка по нему больше не поддерживается).
`cover.id` стабилен при замене изображения через `PATCH fileName`, поэтому
админ-страница может держать список по uuid.

`GET /covers/by-file/{fileName}` — обложку конкретного файла.

`PATCH` с `fileName` заменяет изображение обложки: сервер заново считает
`primaryColor`, `bottomColor` и `blurhash` из нового файла (компоненты
по умолчанию 3×2), обновляет `fileUploadedAt` по `lastModified` нового объекта,
перечитывает `imageWidth`/`imageHeight` из оригинала и сохраняет их, после чего
применяет явно переданные в том же запросе поля.
Неизвестный файл → `404`, не-изображение → `400`, файл, у которого
уже есть другая обложка (UNIQUE `file_name`) → `409`.

`fileUrl` в ответе собирается на лету из `MINIO_PUBLIC_URI`
(`MinioService.buildFileUrl`), поэтому смена публичного домена MinIO не требует
обновления данных.

## Миграции `label`, `file_uploaded_at` и размеров изображения

Колонка `label` добавляется миграцией `sql/migrations/017_add_cover_label.sql`
(`ADD COLUMN IF NOT EXISTS`, идемпотентна; на fresh-bootstrap БД — no-op, так
как `sql/bootstrap.sql` уже создаёт колонку). **Применяйте миграцию ДО деплоя
тега**: код читает и возвращает `label` в каждом ответе обложки, поэтому без
колонки запросы упадут. Существующие строки остаются с `label = NULL` до
первого `POST`/`PATCH`.

Колонка `file_uploaded_at` добавляется миграцией
`sql/migrations/018_add_cover_file_uploaded_at.sql` (тоже
`ADD COLUMN IF NOT EXISTS` и mirror в `sql/bootstrap.sql`). **Применяйте её ДО
деплоя тега**: модуль читает `file_uploaded_at` в каждом ответе и в `ORDER BY`
сортировки по умолчанию. Существующие строки получают `NULL` до бэкфилла
(см. ниже); сортировка `uploadedAt` ставит их в конец (`NULLS LAST`).

Колонки `image_width` / `image_height` добавляются миграцией
`sql/migrations/019_add_cover_image_dimensions.sql` (тоже
`ADD COLUMN IF NOT EXISTS` и mirror в `sql/bootstrap.sql`). **Применяйте её ДО
деплоя тега**: модуль селектит обе колонки в каждом ответе обложки. Существующие
строки получают `NULL` до бэкфилла размеров (см. ниже) — клиент в этом случае
использует собственный layout по умолчанию.

## Вложенный `cover` в ответах каталога

`Sermon`, `Playlist`, `SectionPlaylist` и `PlaylistSermon` содержат
`cover: CoverDto | null`. Все нормализаторы (`SermonService`,
`PlaylistService`, `SectionService`) отдают его на каждом уровне вложенности.

**Приоритет `artwork`:** если обложка назначена, ответное поле `artwork`
берётся из `cover.fileUrl`; иначе — из сохранённой колонки `artwork`. Сама
колонка `artwork` не перезаписывается (обратная совместимость со старыми
клиентами и данными). Помощники — `toNullableCoverResponse` и `resolveArtwork`
в `src/covers/cover.mapper.ts`.

`coverId` в `POST/PATCH /sermons` и `POST/PATCH /playlists` назначает обложку
(`<uuid>`) или снимает её (`null`); несуществующий id → `404`.

## Бэкфилл существующих обложек

Пока таблица `covers` пуста, а `cover_id` не назначен, клиенты рисуют карточки
брендовым fallback-цветом. Скрипт `src/scripts/backfill-covers.ts` (сборка —
`dist/scripts/backfill-covers.js`) проходит по уже существующим проповедям и
плейлистам, создаёт для их artwork обложки тем же путём, что и `POST /covers`
(цвет нижней полосы, основной цвет, BlurHash 3×2), и назначает `cover_id`.

Что считается кандидатом: `artwork <> ''` **и** `cover_id IS NULL`. Кандидаты
читаются keyset-пагинацией (`id > lastId`, батчи по 50) — память не зависит от
размера таблицы.

Имя файла извлекается строго, без догадок:

| Artwork | Результат |
|---------|-----------|
| `${MINIO_PUBLIC_URI}/files/<uuid>.<ext>` | кандидат; `<ext>` из таксономии `shared/media` |
| внешний URL, чужой путь, не-`<uuid>` имя | пропуск `внешний artwork` |
| `<uuid>.mp3/.m4a/.pdf/.fb2` | пропуск `не-изображение` (обложки только из картинок) |
| пустой `artwork` | не кандидат (в выборку не попадает) |

Создание идёт через `CoversService.create` — тот же идемпотентный по `fileName`
путь, что у `POST /covers`: повторный запуск не дублирует обложки, а
существующая возвращается с `created: false` (в итоге — «переиспользовано»).
Связывание — `UPDATE ... WHERE id = $1 AND cover_id IS NULL`: уже назначенная
обложка **никогда** не перезаписывается, проигранная гонка считается пропуском
`cover_id уже занят`. Ошибки по строке (файла нет в хранилище, изображение не
декодируется) не прерывают прогон: строка пропускается, её идентификатор
печатается, а в итоге считается по причинам.

### Флаги

| Флаг | Описание |
|------|----------|
| (без флага) | **dry-run по умолчанию**: читает БД/MinIO, печатает план по каждой строке, ничего не пишет |
| `--apply` | создать обложки и записать `cover_id` |
| `--fill-upload-dates` | вместо бэкфилла обложек заполнить `covers.file_uploaded_at` (дата загрузки файла в MinIO) у строк, где она `NULL` |
| `--fill-image-dimensions` | вместо бэкфилла обложек заполнить `covers.image_width`/`image_height` (размеры оригинала из заголовка изображения) у строк, где ширина `NULL` |
| `-h`, `--help` | справка |

Итог печатает: обработано строк, обложек создано/переиспользовано, сущностей
связано, пропуски по причинам, ошибки по причинам. Повторный запуск с
`--apply` — no-op: связанные строки в выборку не попадают.

### Заполнение дат загрузки (`--fill-upload-dates`)

Для строк `covers`, где `file_uploaded_at IS NULL`, скрипт делает
`statObject(file_name)` в MinIO и сохраняет `lastModified`. Это бэкфилл после
миграции 018: дату знает только хранилище, поэтому без него сортировка
`uploadedAt` отправляет старые обложки в конец. Кандидаты читаются
keyset-пагинацией (`id > lastId`, батчи по 50). По умолчанию — **dry-run**:
печатает, какие даты будут записаны, и ничего не пишет; `--apply` сохраняет.
Идемпотентно: заполненные строки в выборку больше не попадают. Если объекта
нет в хранилище, строка пропускается (остаётся `NULL`) и может быть заполнена
следующим запуском после восстановления файла.

### Заполнение размеров изображения (`--fill-image-dimensions`)

Для строк `covers`, где `image_width IS NULL`, скрипт читает **оригинальный**
объект (`readOriginal`, не превью) и берёт `sharp().metadata()`; EXIF-ориентации
5–8 меняют стороны местами, чтобы размеры совпадали с отображаемой картинкой.
Это бэкфилл после миграции 019: старые обложки без размеров заставляют клиент
использовать layout по умолчанию. Кандидаты читаются keyset-пагинацией
(`id > lastId`, батчи по 50). По умолчанию — **dry-run**: печатает, какие размеры
будут записаны, и ничего не пишет; `--apply` сохраняет. Идемпотентно:
заполненные строки в выборку больше не попадают. Если объекта нет или заголовок
не читается, строка остаётся `NULL` и может быть заполнена следующим запуском.

### Запуск на сервере

В образе уже есть production-сборка, а переменные окружения приходят из
`/slovo/backend/env` (файл systemd-юнита `slovo-backend`), поэтому учётные
данные передавать не нужно. Контейнер уже подключён к сетям `slovo-postgres`
(PgBouncer) и `slovo-minio`; скрипт пишет только в БД (`covers`, `cover_id`) и
читает объекты из MinIO — файловая система контейнера read-only и не трогается.

```bash
ssh root@slovo-propovedi.ru
# dry-run (по умолчанию): план без записи
docker exec slovo-backend node dist/scripts/backfill-covers.js
# запись
docker exec slovo-backend node dist/scripts/backfill-covers.js --apply
# заполнить даты загрузки файлов (после миграции 018)
docker exec slovo-backend node dist/scripts/backfill-covers.js --fill-upload-dates
docker exec slovo-backend node dist/scripts/backfill-covers.js --fill-upload-dates --apply
# заполнить размеры оригинальных изображений (после миграции 019)
docker exec slovo-backend node dist/scripts/backfill-covers.js --fill-image-dimensions
docker exec slovo-backend node dist/scripts/backfill-covers.js --fill-image-dimensions --apply
```

Если образ ещё не содержит `dist/scripts/backfill-covers.js` (релиз со скриптом
не задеплоен), соберите скрипт локально и смонтируйте его в разовый контейнер
из того же образа:

```bash
npm run build                                  # локально: dist/scripts/backfill-covers.js
scp -r dist/scripts root@slovo-propovedi.ru:/tmp/backfill-scripts
# на сервере:
IMAGE=$(docker inspect slovo-backend --format '{{.Config.Image}}')
docker create --rm --name=slovo-backfill \
  --user=$(id -u slovo):$(id -g slovo) \
  --env-file=/slovo/backend/env --network=slovo-postgres \
  -v /tmp/backfill-scripts:/dist/scripts:ro "$IMAGE" \
  node dist/scripts/backfill-covers.js          # добавьте --apply для записи
docker network connect slovo-minio slovo-backfill
docker start -a slovo-backfill                  # после выхода контейнер удалится
```

## Файлы модуля

```
src/covers/
├── covers.module.ts          # регистрация: CoverEntity + MinioModule + UsersModule
├── covers.controller.ts      # 6 роутов, auth как у files-записей
├── covers.service.ts         # create/findOne/recalculate/update + assertExists
├── cover-analysis.ts         # sharp-декодирование, доминанта, blurhash
├── cover-image-dimensions.ts # размеры оригинала (sharp metadata, EXIF-поворот)
├── cover.mapper.ts           # CoverEntity → CoverDto, приоритет artwork
├── entities/cover.entity.ts
└── dto/                      # createZodDto из generated (create/recalculate/update/response)
```

`CoversModule` экспортирует `CoversService`: `SermonModule` и `PlaylistModule`
валидируют через него `coverId` (`assertExists`).

## Связанные документы

- [README.md](./README.md) — индекс модулей
- [minio.md](./minio.md) — чтение превью/оригинала и построение URL
- [sermon.md](./sermon.md), [playlist.md](./playlist.md), [section.md](./section.md) — вложенный `cover` в ответах
- [../db.md](../db.md) — таблица `covers` и FK
- [../contracts/rest-api.md](../contracts/rest-api.md) — контракт эндпоинтов
