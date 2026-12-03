import { UpdateCoverDto } from './update-cover.dto';

const VALID_BLURHASH = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
const VALID_FILE_NAME = '123e4567-e89b-12d3-a456-426614174000.jpg';

describe('UpdateCoverDto', () => {
  it('accepts a base83 BlurHash', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ blurhash: VALID_BLURHASH }).success,
    ).toBe(true);
  });

  it('accepts a body without a BlurHash', () => {
    expect(UpdateCoverDto.schema.safeParse({}).success).toBe(true);
    expect(
      UpdateCoverDto.schema.safeParse({ bottomColor: '#abcdef' }).success,
    ).toBe(true);
  });

  it('rejects characters outside the base83 alphabet', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ blurhash: 'HELLO WORLD!' }).success,
    ).toBe(false);
  });

  it('rejects a BlurHash shorter than 6 characters', () => {
    expect(UpdateCoverDto.schema.safeParse({ blurhash: 'abc' }).success).toBe(
      false,
    );
  });

  it('rejects a BlurHash longer than 90 characters', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ blurhash: 'A'.repeat(91) }).success,
    ).toBe(false);
  });

  it('accepts a stored file name for image replacement', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ fileName: VALID_FILE_NAME }).success,
    ).toBe(true);
  });

  it('rejects a file name outside the stored object shape', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ fileName: 'cover.jpg' }).success,
    ).toBe(false);
  });

  it('accepts a label and trims surrounding whitespace', () => {
    const parsed = UpdateCoverDto.schema.safeParse({ label: '  Пасха  ' });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.label).toBe('Пасха');
  });

  it('accepts an explicit null label (clears it)', () => {
    const parsed = UpdateCoverDto.schema.safeParse({ label: null });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.label).toBeNull();
  });

  it('rejects a label longer than 100 characters', () => {
    expect(
      UpdateCoverDto.schema.safeParse({ label: 'A'.repeat(101) }).success,
    ).toBe(false);
  });
});
