import { FindOperator } from 'typeorm';
import {
  CoverUploadDateRepository,
  runFillUploadDates,
  UploadDateMinio,
} from './fill-cover-upload-dates.runner';

const UPLOAD_DATE = new Date('2026-11-01T09:00:00.000Z');

const makeRepository = (): jest.Mocked<CoverUploadDateRepository> => ({
  find: jest.fn(),
  update: jest.fn(),
});

const makeMinio = (): jest.Mocked<UploadDateMinio> => ({
  getObjectLastModified: jest.fn(),
});

describe('runFillUploadDates', () => {
  it('dry-run stats the files and never writes', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'a.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    const minio = makeMinio();
    minio.getObjectLastModified.mockResolvedValue(UPLOAD_DATE);
    const report = jest.fn();

    const summary = await runFillUploadDates({
      apply: false,
      covers,
      minio,
      report,
    });

    expect(summary).toEqual({ processed: 1, updated: 1, failed: 0 });
    expect(covers.update).not.toHaveBeenCalled();
    expect(minio.getObjectLastModified).toHaveBeenCalledWith('a.jpg');
    expect(report).toHaveBeenCalledWith(
      expect.stringContaining(UPLOAD_DATE.toISOString()),
    );
  });

  it('apply persists the object lastModified and pages by id keyset', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([
        { fileName: 'a.jpg', id: 'cover-1' },
        { fileName: 'b.jpg', id: 'cover-2' },
      ])
      .mockResolvedValueOnce([]);
    covers.update.mockResolvedValue({ affected: 1 });
    const minio = makeMinio();
    minio.getObjectLastModified.mockResolvedValue(UPLOAD_DATE);

    const summary = await runFillUploadDates({
      apply: true,
      batchSize: 2,
      covers,
      minio,
    });

    expect(summary).toEqual({ processed: 2, updated: 2, failed: 0 });
    expect(covers.update).toHaveBeenNthCalledWith(
      1,
      { id: 'cover-1' },
      { fileUploadedAt: UPLOAD_DATE },
    );
    expect(covers.update).toHaveBeenNthCalledWith(
      2,
      { id: 'cover-2' },
      { fileUploadedAt: UPLOAD_DATE },
    );

    const firstWhere = covers.find.mock.calls[0][0].where as {
      fileUploadedAt: FindOperator<unknown>;
      id?: FindOperator<unknown>;
    };
    expect(firstWhere.fileUploadedAt.type).toBe('isNull');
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
    minio.getObjectLastModified.mockResolvedValue(UPLOAD_DATE);

    const first = await runFillUploadDates({ apply: true, covers, minio });
    const second = await runFillUploadDates({ apply: true, covers, minio });

    expect(first.updated).toBe(1);
    expect(second).toEqual({ processed: 0, updated: 0, failed: 0 });
    expect(covers.update).toHaveBeenCalledTimes(1);
  });

  it('reports an unstattable object and leaves the row NULL for a retry', async () => {
    const covers = makeRepository();
    covers.find
      .mockResolvedValueOnce([{ fileName: 'missing.jpg', id: 'cover-1' }])
      .mockResolvedValue([]);
    const minio = makeMinio();
    minio.getObjectLastModified.mockRejectedValue(new Error('NoSuchKey'));
    const report = jest.fn();

    const summary = await runFillUploadDates({
      apply: true,
      covers,
      minio,
      report,
    });

    expect(summary).toEqual({ processed: 1, updated: 0, failed: 1 });
    expect(covers.update).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledWith(expect.stringContaining('NoSuchKey'));
  });

  it('fails fast on an invalid batch size', async () => {
    await expect(
      runFillUploadDates({
        apply: false,
        batchSize: 0,
        covers: makeRepository(),
        minio: makeMinio(),
      }),
    ).rejects.toThrow('batchSize must be positive');
  });
});
