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

  it('trims the search term at the boundary', () => {
    const parsed = FindAllCoversQueryDto.schema.safeParse({
      query: '  Пасха  ',
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.query).toBe('Пасха');
  });
});
