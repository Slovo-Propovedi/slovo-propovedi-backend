import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * A cover image and the colours/blurhash computed from it on the server.
 *
 * `primaryColor` / `bottomColor` / `blurhash` are nullable on purpose: the
 * contract allows a row to exist before its values are calculated (and PATCH
 * can reset a colour to null). `fileName` is the object name in the `files`
 * bucket, so one image has exactly one cover row (unique).
 */
@Entity('covers')
export class CoverEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'file_name', type: 'varchar', unique: true })
  fileName: string;

  @Column({ name: 'label', type: 'varchar', nullable: true })
  label: string | null;

  @Column({ name: 'primary_color', type: 'varchar', nullable: true })
  primaryColor: string | null;

  @Column({ name: 'bottom_color', type: 'varchar', nullable: true })
  bottomColor: string | null;

  @Column({ name: 'blurhash', type: 'varchar', nullable: true })
  blurhash: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  /**
   * When the image object was uploaded to MinIO (`lastModified`). Nullable:
   * existing rows get it from the upload-date backfill, and only MinIO knows
   * the value. Sorting places unknown dates last.
   */
  @Column({ name: 'file_uploaded_at', type: 'timestamptz', nullable: true })
  fileUploadedAt: Date | null;

  /**
   * Pixel dimensions of the ORIGINAL image. Required by the contract but
   * nullable here: existing rows get the values from the dimensions backfill,
   * and only a readable image header can provide them.
   */
  @Column({ name: 'image_width', type: 'integer', nullable: true })
  imageWidth: number | null;

  @Column({ name: 'image_height', type: 'integer', nullable: true })
  imageHeight: number | null;
}
