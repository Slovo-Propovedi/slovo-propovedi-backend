# Модуль `minio` — объектное хранилище

Обёртка над MinIO (`src/minio/minio.service.ts`). Отвечает за bucket `files`, загрузку, public-read policy и статические URL объектов. Используется bootstrap-ом (`createBucketIfNotExists`), модулями `app` (файлы) и `sermon` (best-effort удаление аудио/текста при удалении проповеди).

**Слой:** backend (module `minio`)
**Статус:** актуально

## Клиент

`MinioService` держит один data-plane клиент MinIO:

| Клиент | Поле | Endpoint | Назначение |
|--------|------|----------|------------|
| внутренний (data-plane) | `minioClient` | `MINIO_ENDPOINT` + `MINIO_MAIN_PORT_IN`, `useSSL: false` | загрузка, листинг, удаление и администрирование bucket'а (Docker-сеть) |

> ✅ Presigned-URL больше не генерируются: bucket `files` — public-read by design, а доступ к медиа идёт по статическим URL `${MINIO_PUBLIC_URI}/files/<name>` (`getFileUrl`). Поэтому второй (presign) клиент и `buildPresignClient` удалены.

## Bucket и policy

- **Имя bucket:** `MinioService.BUCKET_NAME = 'files'` (статическая константа).
- `createBucketIfNotExists()` — если bucket не существует, `makeBucket('files', 'us-east-1')`; затем `applyPublicReadPolicy()`.
- `applyPublicReadPolicy()` — политика, дающая **только** `s3:GetObject` на `files/*` для `Principal: '*'`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadGetObject",
      "Effect": "Allow",
      "Principal": "*",
      "Action": ["s3:GetObject"],
      "Resource": ["arn:aws:s3:::files/*"]
    }
  ]
}
```

> ⚠️ Policy применяется **на каждом старте** (`setBucketPolicy` идемпотентен) — существующий bucket, созданный приватным, само-восстанавливается. Выдаётся **только** `s3:GetObject`; upload/list/delete остаются под MinIO-кредами.

## Публичные методы

| Метод | Назначение |
|-------|------------|
| `createBucketIfNotExists()` | обеспечить bucket + public-read (вызывается в `main.ts` на boot) |
| `uploadFile(file): Promise<string>` | сохраняет файл как `randomUUID() + ext` (ext в нижнем регистре) с content-type; возвращает `fileName` |
| `getFileUrl(fileName): Promise<string>` | `\`${MINIO_PUBLIC_URI}/files/<name>\`` (статический URL) |
| `buildFileUrl(fileName): string` | синхронная версия `getFileUrl` для сериализаторов (вложенный `cover.fileUrl`) |
| `readThumbnailOrOriginal(fileName): Promise<Buffer>` | читает превью `thumbs/<uuid>.webp`, при отсутствии — оригинал; источник серверного расчёта цветов/BlurHash обложки |
| `readOriginal(fileName): Promise<Buffer>` | читает сам объект без fallback на превью; нужен, когда важны пиксели/размеры оригинала (размеры обложки читаются отсюда, а не из превью) |
| `listImages(): Promise<StoredImage[]>` | до 500 изображений (jpeg/jpg/png/webp) newest-first для обложек |
| `listOrphans(referenced, limit): Promise<StoredFile[]>` | до `limit` осиротевших медиа-объектов newest-first; стрим останавливается при достижении капа |
| `listAllFiles(): Promise<StoredFile[]>` | полный скан bucket (без капа, стриминг, newest-first) |
| `listFilesWithUsage(referenced): Promise<StoredFileUsage[]>` | полный скан + флаг `used` по переданным наборам referenced-имён |
| `extractFileNameFromUrl(fileUrl)` (static) | вытащить имя объекта из сохранённого URL |
| `getFileExtension(fileName)` (static) | нижний регистр расширения (с точкой); без точки — `''` |
| `isImageFile` / `isAudioOrTextFile` / `isMediaFile` (static) | классификация объекта по расширению |
| `isReferencedAudioOrText(fileName, referenced)` | аудио/текст привязан к проповеди (`referenced.audio`/`referenced.text`); общий расчёт «неиспользуемости» для orphans-скана и `DELETE /files/:fileName` |
| `removeObjectByName(fileName)` | удалить объект из default bucket `files` по имени |
| `getContentType(fileType)` | ext → MIME (`image/*`, `audio/mp3`, `audio/mp4`, `application/pdf`, `application/x-fictionbook` для `.fb2`, иначе `application/octet-stream`) |
| `getContentDisposition(fileType)` | доп. заголовок загрузки: `Content-Disposition: attachment` для `.fb2`, иначе пусто |

> Read-путь orphans ограничен: `listOrphans(referenced, limit)` стримит bucket и останавливается, как только собрано `limit` осиротевших объектов, — накопление ограничено `limit`, а не размером bucket (см. [`app.md`](./app.md)). Полный скан (`listAllFiles`/`listFilesWithUsage`) остаётся **без капа** для orphans-*cleanup*: чтобы удалить все осиротевшие аудио/текст, нужно перечислить весь bucket. Стрим `listObjectsV2` не материализует листинг целиком в памяти; собранный список копится в массиве — на каталоге админ-масштаба это дёшево.

### `uploadFile`

```ts
// Lowercase once: `.MP3` must not be stored as application/octet-stream.
const fileType = MinioService.getFileExtension(file.originalname);
const contentType = this.getContentType(fileType);
const fileName = randomUUID() + fileType;
await this.minioClient.putObject(BUCKET_NAME, fileName, file.buffer, file.size, {
  'Content-Type': contentType,
  ...this.getContentDisposition(fileType), // .fb2 → attachment
});
return fileName;
```

> ✅ Имя объекта = `randomUUID() + ext` — уникально, без коллизий от оригинальных имён; расширение нормализуется в нижний регистр, поэтому `SERMON.MP3` → `<uuid>.mp3` с `audio/mp3`.
>
> ✅ **`.fb2` не отдаётся как XML.** Bucket публичный, а любой XML-тип (`application/xml`, `*+xml`) браузер рендерит как документ: `<script>` в XHTML-namespace внутри загруженной книги выполнился бы на origin MinIO (stored XSS). Поэтому `.fb2` хранится с `Content-Type: application/x-fictionbook` и `Content-Disposition: attachment` — браузер скачивает файл, а читалки, получающие его через `fetch()`, не затронуты. Объекты, загруженные раньше, сохраняют `application/xml`: отдельной миграции для них нет, так как `.fb2` планируется заменить на Markdown.
>
> ✅ Таксономия расширений (`IMAGE_EXTENSIONS`, `AUDIO_EXTENSIONS`, `TEXT_EXTENSIONS`, `AUDIO_TEXT_EXTENSIONS`, `MEDIA_EXTENSIONS`, `getFileExtension`) живёт в `src/shared/media.ts` и реэкспортируется статическими полями `MinioService`. Там же выводится `STORED_FILE_NAME_PATTERN` для валидации `:fileName` — добавили формат в таксономию, и allow-list, classification и path-валидация обновились вместе. Лимит загрузки (100 MB) и `fileFilter` — на уровне контроллера (`src/app/upload-file-filter.ts`, см. [`app.md`](./app.md)).

### `listImages` (cover-reuse)

- Сканирует bucket через общий приватный `scanBucket({ extensions, limit })` (стрим `listObjectsV2`), фильтрует по `IMAGE_EXTENSIONS` = `[.jpeg, .jpg, .png, .webp]`.
- Останавливает стрим при `IMAGE_LIMIT = 500` (ограничивает память на большом bucket).
- Сортирует newest-first по `lastModified`.
- Возвращает `StoredImage[]` = `{ fileName, fileUrl, size, lastModified }` (алиас `StoredFile`).

### `listOrphans` (ограниченный read-скан)

- Сканирует bucket через тот же приватный `scanBucket({ match, limit })`, но `match` классифицирует **на лету**: медиа-расширение И объект не входит в referenced-наборы.
- Стрим останавливается, как только собрано `limit` осиротевших объектов; referenced-объекты и объекты за капом не накапливаются — память ограничена `limit`, а не размером bucket. `scanBucket` держит `settled`-флаг, поэтому «хвостовой» `data`-эвент после `destroy()` не превышает кап.
- Возвращает `StoredFile[]` (newest-first). Используется `GET /files/orphans` (см. [`app.md`](./app.md)).

### `listAllFiles` / `listFilesWithUsage` (полный скан)

- `listAllFiles()` — весь bucket, без фильтра по расширению и без капа, newest-first; `StoredFile[]` = `{ fileName, fileUrl, size, lastModified }`.
- `listFilesWithUsage(referenced)` — тот же скан, каждый объект классифицируется по расширению и помечается `used`: изображения сверяются с `referenced.artwork`, аудио/текст — с `referenced.audio` + `referenced.text`; объекты вне медиа-таксономии никогда не помечаются `used`. Возвращает `StoredFileUsage[]` = `{ ..., used }`.
- Оба метода используют общий `scanBucket` без `limit` — стрим не материализует листинг в памяти целиком; собранный список копится в массиве.
- Полный скан нужен orphans-*cleanup* (`POST /files/orphans/cleanup`), чтобы удалить **все** осиротевшие аудио/текст; read-эндпоинт `GET /files/orphans` использует ограниченный `listOrphans`. Наборы referenced-имён строит контроллер из БД через `extractFileNameFromUrl`.

### `extractFileNameFromUrl`

```ts
static extractFileNameFromUrl(fileUrl: string): string {
  // pathname сегменты; путь ДОЛЖЕН начинаться с bucket 'files', имя объекта — после него
  // throws, если путь не начинается с default bucket или не содержит имени объекта
}
```

Проверяется **только путь**: он должен начинаться с default bucket (`files`); **host не проверяется** — сохранённые URL переживают смену домена `MINIO_PUBLIC_URI`. URL, чей путь не начинается с bucket (например, `https://cdn.example.com/podcast/files/ep1.mp3`), бросает ошибку — иначе чужой путь мог бы удалить объект из НАШЕГО bucket.

Используется в `collectReferencedFileNames` (`src/minio/referenced-files.ts`) — общем построителе referenced-наборов для orphans-эндпоинтов (`AppController`) и очистки файлов при удалении проповеди (`SermonService.remove`), — и там же в `SermonService` для разбора удаляемого URL.

### `removeObjectByName`

```ts
async removeObjectByName(fileName: string): Promise<void> {
  await this.minioClient.removeObject(MinioService.BUCKET_NAME, fileName);
}
```

Удаляет объект по имени (без разбора URL). Удаление несуществующего объекта — no-op (S3 DeleteObject идемпотентен). Используется `DELETE /files/:fileName`, `POST /files/orphans/cleanup` и best-effort очисткой файлов в `SermonService.remove` (после проверки имени и ссылок, см. [`sermon.md`](./sermon.md)).

> ⚠️ **TOCTOU между проверкой ссылок и удалением.** `DELETE /files/:fileName` и orphans-cleanup сначала читают referenced-наборы из БД, а затем вызывают `removeObjectByName`; проверка и удаление в MinIO **не атомарны**. В окне (миллисекунды) между `SELECT` и `removeObject` параллельная запись может привязать файл к проповеди/плейлисту, и объект будет удалён, хотя уже используется. При админ-масштабе (единичные ручные операции) это принятый компромисс; полноценное решение — re-check после удаления или транзакционная блокировка ссылок, оставлено как возможное будущее улучшение. Orphans-cleanup удаляет только аудио/текст, изображения не трогает.

### `isReferencedAudioOrText`

```ts
isReferencedAudioOrText(fileName: string, referenced: ReferencedFileNames): boolean {
  return referenced.audio.has(fileName) || referenced.text.has(fileName);
}
```

Единая точка проверки «аудио/текст привязан к проповеди»: используется внутри приватного `isReferenced` (классификация orphans-скана `listOrphans`/`listFilesWithUsage`) и в `AppController.removeFile` для `DELETE /files/:fileName`, чтобы удаление и orphans-скан трактовали «неиспользуемость» одинаково.

## Превью изображений (`thumbs/`)

Обложки загружаются оригиналами (часто 1–1,7 МБ, ~1000 px), а клиенты показывают их в карточках шириной до ~430 dp. Поэтому рядом с каждым изображением хранится превью:

- **Имя:** `<uuid>.<ext>` → `thumbs/<uuid>.webp` (`getThumbnailName`, `THUMBNAIL_PREFIX` в `src/shared/media.ts`). URL — тот же статический путь: `${MINIO_PUBLIC_URI}/files/thumbs/<uuid>.webp`. **Это контракт по соглашению**, поле в API не добавлялось: клиент выводит адрес превью из `artwork` и при ошибке загрузки откатывается на оригинал.
- **Формат:** WebP, качество 80, длинная сторона ≤ `THUMBNAIL_MAX_SIDE = 640` px, без увеличения маленьких; EXIF-ориентация применяется (`sharp().rotate()`). Генерация — `createThumbnail` (`src/minio/thumbnail.ts`, зависимость `sharp`; в образе `node:24-alpine` работает из готовой musl-сборки, install-скрипты не нужны).
- **Создание:** `uploadFile` для изображения сразу пишет превью (`storeThumbnail`). Best effort: ошибка логируется и **не** валит загрузку.
- **Удаление:** `removeObjectByName` для изображения удаляет и превью (best effort).
- **Невидимость:** `scanBucket` пропускает объекты с префиксом `thumbs/` — превью не попадают ни в галерею обложек (`GET /files`), ни в сканы/очистку осиротевших.
- **Дозаполнение:** `backfillThumbnails()` запускается в фоне после `createBucketIfNotExists` на каждом старте (`main.ts`, `void` — старт не ждёт и не падает). Создаёт превью только для изображений без него (идемпотентно), последовательно — плоская нагрузка на память/CPU; итог пишет в лог, когда было что делать. Так существующие картинки получили превью при первом деплое, а пропущенные (сбой генерации) догоняются при следующем рестарте.

## `Cache-Control` объектов

Имена объектов — случайные UUID, файл никогда не перезаписывается на месте (замена — новый объект), поэтому всё содержимое bucket'а можно кэшировать навсегда: `MinioService.CACHE_CONTROL = 'public, max-age=31536000, immutable'`.

- **Новые объекты:** `uploadFile` (любой тип) и `storeThumbnail` пишут заголовок в метаданные объекта; MinIO отдаёт его в ответах на `GET`/`HEAD`. Ответы с ошибкой (404 и т. п.) заголовка не получают — поэтому он задан на объектах, а не middleware-ом Traefik (тот повесил бы его и на 404, и ещё не созданное превью «застряло» бы в кэше браузера на год).
- **Существующие объекты:** `backfillCacheControl()` — фоновая задача на старте (`main.ts`, после `backfillThumbnails`). MinIO не меняет метаданные на месте, поэтому объект копируется сам в себя (`copyObject`, `MetadataDirective: REPLACE`, `Content-Type`/`Content-Disposition` переносятся из `statObject`) — это сдвигает `lastModified`, и изображения обрабатываются от старых к новым, чтобы сохранился их относительный порядок «новые первыми» в галерее обложек. Обрабатываются только изображения и превью: переписывать гигабайты аудио ради заголовка не стоит, аудио/текст получают его только при новой загрузке. Идемпотентно (объекты с заголовком пропускаются), последовательно, не бросает. Проверено на версии MinIO из плейбука (`RELEASE.2025-09-07T16-13-09Z`).

## Связанные документы

- [README.md](./README.md) — индекс модулей
- [app.md](./app.md) — файловые эндпоинты, использующие `MinioService`
- [covers.md](./covers.md) — серверный расчёт цветов/BlurHash поверх превью (`readThumbnailOrOriginal`)
- [sermon.md](./sermon.md) — best-effort удаление аудио/текста через `removeObjectByName` с проверкой ссылок
- [../architecture.md](../architecture.md) — env (`MINIO_*`, `MINIO_PUBLIC_URI`), bucket на boot
- [../contracts/rest-api.md](../contracts/rest-api.md) — контракт загрузки файлов
