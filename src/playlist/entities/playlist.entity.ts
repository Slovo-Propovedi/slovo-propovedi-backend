import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  Relation,
} from 'typeorm';
import { SectionPlaylistJoinEntity } from 'src/section/entities/section-playlist-join.entity';
import { CoverEntity } from 'src/covers/entities/cover.entity';
import { PlaylistSermonJoinEntity } from './playlist-sermon-join.entity';

@Entity('playlist')
export class PlaylistEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'title', type: 'varchar' })
  title: string;

  @Column({ name: 'description', type: 'varchar' })
  description: string;

  @Column({ name: 'artwork', type: 'varchar' })
  artwork: string;

  // Cover takes precedence over the legacy `artwork` string in responses; the
  // stored artwork column is kept for backward compatibility.
  @Column({ name: 'cover_id', type: 'uuid', nullable: true })
  coverId?: string | null;

  @ManyToOne(() => CoverEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cover_id' })
  cover?: Relation<CoverEntity> | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => SectionPlaylistJoinEntity, (join) => join.playlist, {
    cascade: true,
  })
  sectionJoins: SectionPlaylistJoinEntity[];

  @OneToMany(() => PlaylistSermonJoinEntity, (join) => join.playlist, {
    cascade: true,
  })
  sermonJoins: PlaylistSermonJoinEntity[];
}
