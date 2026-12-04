import { FindAllCoversQueryDto } from './find-all-covers-query.dto';

describe('FindAllCoversQueryDto', () => {
  it.each(['name', 'uploadedAt', 'id'])('accepts sortBy=%s', (sortBy) => {
    expect(FindAllCoversQueryDto.schema.safeParse({ sortBy }).success).toBe(
      true,
    );
  });

  it('defaults sortBy to uploadedAt', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({});

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.sortBy).toBe('uploadedAt');
  });

  it('rejects a sort key outside the contract enum', () => {
    expect(
      FindAllCoversQueryDto.schema.safeParse({ sortBy: 'createdAt' }).success,
    ).toBe(false);
  });

  it.each(['asc', 'desc'])('accepts order=%s', (order) => {
    expect(FindAllCoversQueryDto.schema.safeParse({ order }).success).toBe(
      true,
    );
  });

  it('leaves order undefined when absent so sortBy defaults decide', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({});

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.order).toBeUndefined();
  });

  it.each(['name', 'uploadedAt', 'id'])(
    'accepts order with sortBy=%s',
    (sortBy) => {
      expect(
        FindAllCoversQueryDto.schema.safeParse({ order: 'asc', sortBy })
          .success,
      ).toBe(true);
    },
  );

  it('rejects an order outside asc/desc', () => {
    expect(
      FindAllCoversQueryDto.schema.safeParse({ order: 'ascending' }).success,
    ).toBe(false);
  });

  it('trims the search term at the boundary', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({
      query: '  Пасха  ',
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.query).toBe('Пасха');
  });

  it('coerces limit and offset from strings to numbers', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({
      limit: '3',
      offset: '6',
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.limit).toBe(3);
    expect(parsed.success && parsed.data.offset).toBe(6);
  });

  it('keeps the documented defaults when params are absent', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({});

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.limit).toBe(30);
    expect(parsed.success && parsed.data.offset).toBe(0);
  });

  it('rejects a non-numeric limit', () => {
    expect(
      FindAllCoversQueryDto.schema.safeParse({ limit: 'abc' }).success,
    ).toBe(false);
  });

  it.each(['0', '101'])('rejects an out-of-range limit=%s', (limit) => {
    expect(FindAllCoversQueryDto.schema.safeParse({ limit }).success).toBe(
      false,
    );
  });

  it('rejects a negative offset', () => {
    expect(
      FindAllCoversQueryDto.schema.safeParse({ offset: '-5' }).success,
    ).toBe(false);
  });
});
