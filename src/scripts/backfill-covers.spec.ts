import { BadRequestException, NotFoundException } from '@nestjs/common';
import { FindOperator } from 'typeorm';
import { classifyArtwork } from './artwork-file';
import {
  ArtworkRow,
  BackfillCoverService,
  BackfillSource,
  runBackfillCovers,
} from './backfill-covers.runner';
import {
  CoverBackfillRepository,
  createBackfillSource,
} from './backfill-covers.source';

const UUID = '123e4567-e89b-12d3-a456-426614174000';
const IMAGE_URL = `https://minio.test/files/${UUID}.jpg`;
const OTHER_IMAGE_URL = `https://minio.test/files/223e4567-e89b-12d3-a456-426614174000.jpeg`;
const EXTERNAL_URL = 'https://cdn.example.com/podcast/art.jpg';
const NON_IMAGE_URL = `https://minio.test/files/${UUID}.mp3`;

const makeCovers = (): jest.Mocked<BackfillCoverService> => ({
  create: jest.fn(),
  findByFileName: jest.fn(),
});

const makeSource = (
  batches: ArtworkRow[][],
  linkResults: boolean[] = [],
): jest.Mocked<BackfillSource> => {
  const fetchBatch = jest.fn();
  for (const batch of batches) {
    fetchBatch.mockResolvedValueOnce(batch);
  }
  fetchBatch.mockResolvedValue([]);

  const linkCover = jest.fn();
  for (const result of linkResults) {
    linkCover.mockResolvedValueOnce(result);
  }
  linkCover.mockResolvedValue(true);

  return { fetchBatch, kind: 'sermon', linkCover };
};

describe('classifyArtwork', () => {
  it('accepts a stored uuid-named image URL', () => {
    expect(classifyArtwork(IMAGE_URL)).toEqual({
      fileName: `${UUID}.jpg`,
      kind: 'image',
    });
  });

  it('skips an external URL without guessing a file name', () => {
    expect(classifyArtwork(EXTERNAL_URL)).toEqual({
      kind: 'skip',
      reason: 'external-artwork',
    });
  });

  it('skips a /files/ URL whose name is not a stored uuid name', () => {
    expect(
      classifyArtwork('https://minio.test/files/legacy-artwork.jpg'),
    ).toEqual({
      fileName: 'legacy-artwork.jpg',
      kind: 'skip',
      reason: 'external-artwork',
    });
  });

  it('skips malformed and protocol-less artwork', () => {
    expect(classifyArtwork('not a url')).toEqual({
      kind: 'skip',
      reason: 'external-artwork',
    });
  });

  it('skips a stored non-image object', () => {
    expect(classifyArtwork(NON_IMAGE_URL)).toEqual({
      fileName: `${UUID}.mp3`,
      kind: 'skip',
      reason: 'non-image',
    });
  });

  it('skips stored pdf/fb2 objects as non-images', () => {
    expect(
      classifyArtwork(`https://minio.test/files/${UUID}.pdf`),
    ).toMatchObject({ kind: 'skip', reason: 'non-image' });
    expect(
      classifyArtwork(`https://minio.test/files/${UUID}.fb2`),
    ).toMatchObject({ kind: 'skip', reason: 'non-image' });
  });
});

describe('createBackfillSource', () => {
  const makeRepository = (): jest.Mocked<CoverBackfillRepository> => ({
    find: jest.fn(),
    update: jest.fn(),
  });

  it('fetches only rows with artwork set and cover_id NULL, keyset-paged', async () => {
    const repository = makeRepository();
    repository.find.mockResolvedValue([]);
    const source = createBackfillSource('sermon', repository, 25);

    await source.fetchBatch('row-10');

    const options = repository.find.mock.calls[0][0];
    expect(options).toMatchObject({
      order: { id: 'ASC' },
      select: { artwork: true, id: true },
      take: 25,
    });
    const where = options.where as {
      artwork: FindOperator<unknown>;
      coverId: FindOperator<unknown>;
      id: FindOperator<unknown>;
    };
    expect(where.artwork.type).toBe('not');
    expect(where.coverId.type).toBe('isNull');
    expect(where.id.type).toBe('moreThan');
  });

  it('links only a NULL cover_id and reports a lost race as false', async () => {
    const repository = makeRepository();
    repository.update.mockResolvedValueOnce({ affected: 1 });
    const source = createBackfillSource('playlist', repository, 10);

    expect(await source.linkCover('row-1', 'cover-1')).toBe(true);

    const [criteria, partial] = repository.update.mock.calls[0];
    expect(partial).toEqual({ coverId: 'cover-1' });
    expect((criteria.coverId as FindOperator<unknown>).type).toBe('isNull');
    expect(criteria.id).toBe('row-1');

    repository.update.mockResolvedValueOnce({ affected: 0 });
    expect(await source.linkCover('row-2', 'cover-1')).toBe(false);
  });
});

describe('runBackfillCovers', () => {
  it('creates a cover through the covers service and links the entity', async () => {
    const covers = makeCovers();
    covers.create.mockResolvedValue({
      cover: { id: 'cover-1' },
      created: true,
    });
    const source = makeSource([[{ artwork: IMAGE_URL, id: 'sermon-1' }]]);

    const summary = await runBackfillCovers({
      apply: true,
      covers,
      sources: [source],
    });

    expect(summary).toMatchObject({
      coversCreated: 1,
      coversReused: 0,
      linked: 1,
      processed: 1,
    });
    expect(covers.create).toHaveBeenCalledWith({ fileName: `${UUID}.jpg` });
    expect(source.linkCover).toHaveBeenCalledWith('sermon-1', 'cover-1');
  });

  it('reuses an existing cover instead of creating a duplicate', async () => {
    const covers = makeCovers();
    covers.create.mockResolvedValue({
      cover: { id: 'cover-existing' },
      created: false,
    });
    const source = makeSource([[{ artwork: IMAGE_URL, id: 'sermon-1' }]]);

    const summary = await runBackfillCovers({
      apply: true,
      covers,
      sources: [source],
    });

    expect(summary).toMatchObject({ coversCreated: 0, coversReused: 1 });
    expect(source.linkCover).toHaveBeenCalledWith('sermon-1', 'cover-existing');
  });

  it('never overwrites cover_id: a zero-row update is skipped and counted', async () => {
    const covers = makeCovers();
    covers.create.mockResolvedValue({
      cover: { id: 'cover-1' },
      created: true,
    });
    const source = makeSource(
      [[{ artwork: IMAGE_URL, id: 'sermon-1' }]],
      [false],
    );

    const summary = await runBackfillCovers({
      apply: true,
      covers,
      sources: [source],
    });

    expect(summary).toMatchObject({
      linked: 0,
      skipped: { alreadyLinked: 1 },
    });
  });

  it('dry-run resolves covers read-only and never writes', async () => {
    const covers = makeCovers();
    covers.findByFileName.mockResolvedValue(null);
    const source = makeSource([
      [
        { artwork: IMAGE_URL, id: 'sermon-1' },
        { artwork: IMAGE_URL, id: 'sermon-2' },
      ],
    ]);

    const summary = await runBackfillCovers({
      apply: false,
      covers,
      sources: [source],
    });

    expect(summary).toMatchObject({
      coversCreated: 1,
      coversReused: 0,
      linked: 2,
      processed: 2,
    });
    expect(covers.create).not.toHaveBeenCalled();
    expect(covers.findByFileName).toHaveBeenCalledTimes(1);
    expect(source.linkCover).not.toHaveBeenCalled();
  });

  it('dry-run counts an already existing cover as reused', async () => {
    const covers = makeCovers();
    covers.findByFileName.mockResolvedValue({ id: 'cover-1' });
    const source = makeSource([[{ artwork: IMAGE_URL, id: 'sermon-1' }]]);

    const summary = await runBackfillCovers({
      apply: false,
      covers,
      sources: [source],
    });

    expect(summary).toMatchObject({ coversCreated: 0, coversReused: 1 });
  });

  it('is idempotent: a second run finds no candidates and writes nothing', async () => {
    const covers = makeCovers();
    covers.create.mockResolvedValue({
      cover: { id: 'cover-1' },
      created: true,
    });
    const first = makeSource([[{ artwork: IMAGE_URL, id: 'sermon-1' }]]);
    await runBackfillCovers({ apply: true, covers, sources: [first] });

    const second = makeSource([[]]);
    const summary = await runBackfillCovers({
      apply: true,
      covers,
      sources: [second],
    });

    expect(summary).toMatchObject({
      coversCreated: 0,
      linked: 0,
      processed: 0,
    });
    expect(second.linkCover).not.toHaveBeenCalled();
    expect(covers.create).toHaveBeenCalledTimes(1);
  });

  it('groups skips and errors by reason with identifiers in the report', async () => {
    const covers = makeCovers();
    const thirdImage = `https://minio.test/files/323e4567-e89b-12d3-a456-426614174000.png`;
    const source = makeSource([
      [
        { artwork: EXTERNAL_URL, id: 's-external' },
        { artwork: NON_IMAGE_URL, id: 's-non-image' },
        { artwork: IMAGE_URL, id: 's-missing' },
        { artwork: OTHER_IMAGE_URL, id: 's-undecodable' },
        { artwork: thirdImage, id: 's-other' },
      ],
    ]);
    const report = jest.fn();

    covers.create.mockImplementationOnce(async () => {
      throw new NotFoundException('image missing');
    });
    covers.create.mockImplementationOnce(async () => {
      throw new BadRequestException('cannot decode');
    });
    covers.create.mockImplementationOnce(async () => {
      throw new Error('database exploded');
    });

    const summary = await runBackfillCovers({
      apply: true,
      covers,
      report,
      sources: [source],
    });

    expect(summary.processed).toBe(5);
    expect(summary.skipped).toMatchObject({ externalArtwork: 1, nonImage: 1 });
    expect(summary.errors).toMatchObject({
      missingFile: 1,
      other: 1,
      undecodable: 1,
    });
    expect(summary.linked).toBe(0);
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining('[sermon s-missing]'),
    );
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining('файл не найден в хранилище'),
    );
  });

  it('fails fast on an invalid batch size', async () => {
    await expect(
      runBackfillCovers({
        apply: false,
        batchSize: 0,
        covers: makeCovers(),
        sources: [],
      }),
    ).rejects.toThrow('batchSize must be positive');
  });
});
