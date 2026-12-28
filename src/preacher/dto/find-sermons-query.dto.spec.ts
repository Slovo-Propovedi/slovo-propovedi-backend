import { FindSermonsQueryDto } from './find-sermons-query.dto';

const UUID = '123e4567-e89b-12d3-a456-426614174000';
const PAGE_TAKE_EXCLUSIVITY_MESSAGE =
  'page and limit are mutually exclusive with take and cursor';

describe('FindSermonsQueryDto (offset vs keyset exclusivity)', () => {
  it('accepts an empty query', () => {
    expect(FindSermonsQueryDto.schema.safeParse({}).success).toBe(true);
  });

  it('accepts the keyset mode (take/cursor) without page', () => {
    const result = FindSermonsQueryDto.schema.safeParse({
      take: '10',
      cursor: UUID,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.take).toBe(10);
    }
  });

  it('accepts the offset mode (page/limit) without take/cursor and coerces numbers', () => {
    const result = FindSermonsQueryDto.schema.safeParse({
      page: '2',
      limit: '20',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(2);
      expect(result.data.limit).toBe(20);
    }
  });

  it('accepts limit without page', () => {
    expect(FindSermonsQueryDto.schema.safeParse({ limit: '20' }).success).toBe(
      true,
    );
  });

  it('accepts page without limit', () => {
    expect(FindSermonsQueryDto.schema.safeParse({ page: '2' }).success).toBe(
      true,
    );
  });

  it('rejects page combined with take', () => {
    const result = FindSermonsQueryDto.schema.safeParse({
      page: '1',
      take: '10',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['page'],
            message: PAGE_TAKE_EXCLUSIVITY_MESSAGE,
          }),
        ]),
      );
    }
  });

  it('rejects page combined with cursor', () => {
    expect(
      FindSermonsQueryDto.schema.safeParse({ page: '1', cursor: UUID }).success,
    ).toBe(false);
  });

  it('rejects limit combined with take', () => {
    expect(
      FindSermonsQueryDto.schema.safeParse({ limit: '20', take: '10' }).success,
    ).toBe(false);
  });

  it('rejects limit combined with cursor', () => {
    expect(
      FindSermonsQueryDto.schema.safeParse({ limit: '20', cursor: UUID })
        .success,
    ).toBe(false);
  });

  it('rejects out-of-range and unknown parameters', () => {
    expect(FindSermonsQueryDto.schema.safeParse({ limit: '101' }).success).toBe(
      false,
    );
    expect(FindSermonsQueryDto.schema.safeParse({ page: '0' }).success).toBe(
      false,
    );
    expect(
      FindSermonsQueryDto.schema.safeParse({ page: '100001' }).success,
    ).toBe(false);
    expect(FindSermonsQueryDto.schema.safeParse({ take: '101' }).success).toBe(
      false,
    );
    expect(FindSermonsQueryDto.schema.safeParse({ cursor: '' }).success).toBe(
      false,
    );
    expect(FindSermonsQueryDto.schema.safeParse({ sort: 'date' }).success).toBe(
      false,
    );
  });
});
