import { CreateCoverDto } from './create-cover.dto';

const VALID_FILE_NAME = '123e4567-e89b-12d3-a456-426614174000.jpg';

describe('CreateCoverDto', () => {
  it('accepts a cover without a label', () => {
    expect(
      CreateCoverDto.schema.safeParse({ fileName: VALID_FILE_NAME }).success,
    ).toBe(true);
  });

  it('accepts a label and trims surrounding whitespace', () => {
    const parsed = CreateCoverDto.schema.safeParse({
      fileName: VALID_FILE_NAME,
      label: '  Пасха  ',
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.label).toBe('Пасха');
  });

  it('rejects a label longer than 100 characters', () => {
    expect(
      CreateCoverDto.schema.safeParse({
        fileName: VALID_FILE_NAME,
        label: 'A'.repeat(101),
      }).success,
    ).toBe(false);
  });
});
