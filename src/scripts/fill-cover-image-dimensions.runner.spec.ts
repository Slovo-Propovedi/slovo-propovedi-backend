import { FindOperator } from 'typeorm';
import { readCoverImageDimensions } from '../covers/cover-image-dimensions';
import {
  CoverImageDimensionsRepository,
  DimensionsMinio,
  runFillImageDimensions,
} from './fill-cover-image-dimensions.runner';

jest.mock('../covers/cover-image-dimensions', () => ({
  readCoverImageDimensions: jest.fn(),
}));

const mockedReadDimensions = readCoverImageDimensions as jest.MockedFunction<
  typeof readCoverImageDimensions
>;

const DIMENSIONS = { imageHeight: 800, imageWidth: 1200 };

const makeRepository = (): jest.Mocked<CoverImageDimensionsRepository> => ({
  find: jest.fn(),
  update: jest.fn(),
});

const makeMinio = (): jest.Mocked<DimensionsMinio> => ({
  readOriginal: jest.fn(),
});

describe('runFillImageDimensions', () => {
  beforeEach(() => {
    mockedReadDimensions.mockReset();
    mockedReadDimensions.mockResolvedValue(DIMENSIONS);
  });

  it('dry-run reads the originals and never writes', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'a.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    const minio = makeMinio();
    minio.readOriginal.mockResolvedValue(Buffer.from('original'));
    const report = jest.fn();

    const summary = await runFillImageDimensions({
      apply: false,
      covers,
      minio,
      report,
    });

    expect(summary).toEqual({ processed: 1, updated: 1, failed: 0 });
    expect(covers.update).not.toHaveBeenCalled();
    expect(minio.readOriginal).toHaveBeenCalledWith('a.jpg');
    expect(report).toHaveBeenCalledWith(expect.stringContaining('1200×800'));
  });

  it('apply persists the dimensions and pages by id keyset', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([
        { fileName: 'a.jpg', id: 'cover-1' },
        { fileName: 'b.jpg', id: 'cover-2' },
      ])
      .mockResolvedValueOnce([]);
    covers.update.mockResolvedValue({ affected: 1 });
    const minio = makeMinio();
    minio.readOriginal.mockResolvedValue(Buffer.from('original'));

    const summary = await runFillImageDimensions({
      apply: true,
      batchSize: 2,
      covers,
      minio,
    });

    expect(summary).toEqual({ processed: 2, updated: 2, failed: 0 });
    expect(covers.update).toHaveBeenNthCalledWith(
      1,
      { id: 'cover-1' },
      { imageHeight: 800, imageWidth: 1200 },
    );
    expect(covers.update).toHaveBeenNthCalledWith(
      2,
      { id: 'cover-2' },
      { imageHeight: 800, imageWidth: 1200 },
    );

    const firstWhere = covers.find.mock.calls[0][0].where as {
      imageWidth: FindOperator<unknown>;
      id?: FindOperator<unknown>;
    };
    expect(firstWhere.imageWidth.type).toBe('isNull');
    expect(firstWhere.id).toBeUndefined();

    const secondWhere = covers.find.mock.calls[1][0].where as {
      id: FindOperator<unknown>;
    };
    expect(secondWhere.id.type).toBe('moreThan');
    expect(secondWhere.id.value).toBe('cover-2');
  });

  it('is idempotent: filled rows leave the candidate set', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'a.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    covers.update.mockResolvedValue({ affected: 1 });
    const minio = makeMinio();
    minio.readOriginal.mockResolvedValue(Buffer.from('original'));

    const first = await runFillImageDimensions({ apply: true, covers, minio });
    const second = await runFillImageDimensions({ apply: true, covers, minio });

    expect(first.updated).toBe(1);
    expect(second).toEqual({ processed: 0, updated: 0, failed: 0 });
    expect(covers.update).toHaveBeenCalledTimes(1);
  });

  it('reports an unreadable object and leaves the row NULL for a retry', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'missing.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    const minio = makeMinio();
    minio.readOriginal.mockRejectedValue(new Error('NoSuchKey'));
    const report = jest.fn();

    const summary = await runFillImageDimensions({
      apply: true,
      covers,
      minio,
      report,
    });

    expect(summary).toEqual({ processed: 1, updated: 0, failed: 1 });
    expect(covers.update).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(expect.stringContaining('NoSuchKey'));
  });

  it('reports an image whose header has no dimensions', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'odd.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    const minio = makeMinio();
    minio.readOriginal.mockResolvedValue(Buffer.from('original'));
    mockedReadDimensions.mockResolvedValue(null);
    const report = jest.fn();

    const summary = await runFillImageDimensions({
      apply: true,
      covers,
      minio,
      report,
    });

    expect(summary).toEqual({ processed: 1, updated: 0, failed: 1 });
    expect(covers.update).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(expect.stringContaining('NULL'));
  });

  it('fails fast on an invalid batch size', async () => {
    await expect(
      runFillImageDimensions({
        apply: false,
        batchSize: 0,
        covers: makeRepository(),
        minio: makeMinio(),
      }),
    ).rejects.toThrow('batchSize must be positive');
  });
});
