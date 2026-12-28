import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Relation,
} from 'typeorm';
import { CoverEntity } from 'src/covers/entities/cover.entity';

@Entity('preachers')
export class PreacherEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'name', type: 'varchar' })
  name: string;

  @Column({ name: 'avatar_cover_id', type: 'uuid', nullable: true })
  coverId?: string | null;

  @ManyToOne(() => CoverEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'avatar_cover_id' })
  cover?: Relation<CoverEntity> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
