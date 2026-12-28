import { CreatePreacherDto } from './create-preacher.dto';
import { UpdatePreacherDto } from './update-preacher.dto';
import { FindAllPreachersQueryDto } from './find-all-preachers-query.dto';

const UUID = '123e4567-e89b-12d3-a456-426614174000';

describe('Preacher DTO', () => {
  describe('CreatePreacherDto', () => {
    it('accepts a name without coverId', () => {
      const result = CreatePreacherDto.schema.safeParse({ name: 'Иоанн' });
      expect(result.success).toBe(true);
    });

    it('accepts a name with a coverId uuid', () => {
      const result = CreatePreacherDto.schema.safeParse({
        name: 'Иоанн',
        coverId: UUID,
      });
      expect(result.success).toBe(true);
    });

    it('accepts a name with a null coverId', () => {
      const result = CreatePreacherDto.schema.safeParse({
        name: 'Иоанн',
        coverId: null,
      });
      expect(result.success).toBe(true);
    });

    it('rejects a name above the schema maximum', () => {
      const result = CreatePreacherDto.schema.safeParse({
        name: 'a'.repeat(201),
      });
      expect(result.success).toBe(false);
    });

    it('rejects unknown keys', () => {
      const result = CreatePreacherDto.schema.safeParse({
        name: 'Иоанн',
        extra: true,
      });
      expect(result.success).toBe(false);
    });

    it('rejects a non-uuid coverId', () => {
      const result = CreatePreacherDto.schema.safeParse({
        name: 'Иоанн',
        coverId: 'not-a-uuid',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('UpdatePreacherDto', () => {
    it('accepts an empty body', () => {
      const result = UpdatePreacherDto.schema.safeParse({});
      expect(result.success).toBe(true);
    });

    it('accepts a name-only body', () => {
      const result = UpdatePreacherDto.schema.safeParse({ name: 'Иоанн' });
      expect(result.success).toBe(true);
    });

    it('accepts a null coverId (clear avatar)', () => {
      const result = UpdatePreacherDto.schema.safeParse({ coverId: null });
      expect(result.success).toBe(true);
    });

    it('accepts a coverId uuid', () => {
      const result = UpdatePreacherDto.schema.safeParse({ coverId: UUID });
      expect(result.success).toBe(true);
    });

    it('rejects a name above the schema maximum', () => {
      const result = UpdatePreacherDto.schema.safeParse({
        name: 'a'.repeat(201),
      });
      expect(result.success).toBe(false);
    });

    it('rejects unknown keys', () => {
      const result = UpdatePreacherDto.schema.safeParse({ avatar: 'x' });
      expect(result.success).toBe(false);
    });

    it('rejects a non-uuid coverId', () => {
      const result = UpdatePreacherDto.schema.safeParse({
        coverId: 'not-a-uuid',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('FindAllPreachersQueryDto', () => {
    it('accepts an empty query', () => {
      const result = FindAllPreachersQueryDto.schema.safeParse({});
      expect(result.success).toBe(true);
    });

    it('accepts a search query and trims it', () => {
      const result = FindAllPreachersQueryDto.schema.safeParse({
        search: '  Иоанн  ',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.search).toBe('Иоанн');
      }
    });

    it('rejects a search query above the schema maximum', () => {
      const result = FindAllPreachersQueryDto.schema.safeParse({
        search: 'a'.repeat(201),
      });
      expect(result.success).toBe(false);
    });

    it('rejects an empty search query', () => {
      const result = FindAllPreachersQueryDto.schema.safeParse({ search: '' });
      expect(result.success).toBe(false);
    });

    it('rejects unknown keys', () => {
      const result = FindAllPreachersQueryDto.schema.safeParse({
        page: '1',
      });
      expect(result.success).toBe(false);
    });
  });
});
