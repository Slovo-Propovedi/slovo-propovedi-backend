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
import { PlaylistSermonJoinEntity } from 'src/playlist/entities/playlist-sermon-join.entity';
import { CoverEntity } from 'src/covers/entities/cover.entity';
import { SermonPreacherJoinEntity } from 'src/preacher/entities/sermon-preacher-join.entity';

@Entity('sermon')
export class SermonEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'title', type: 'varchar' })
  title: string;

  @Column({ name: 'description', type: 'varchar' })
  description: string;

  @Column({ name: 'text-file-url', type: 'varchar', nullable: true })
  textFileUrl?: string;

  @Column({ name: 'audio-url', type: 'varchar', nullable: true })
  audioUrl?: string;

  @Column({ name: 'youtube-url', type: 'varchar', nullable: true })
  youtubeUrl?: string;

  @Column({ name: 'artist', type: 'varchar' })
  artist: string;

  @Column({ name: 'artwork', type: 'varchar' })
  artwork: string;

  // Cover takes precedence over the legacy `artwork` string in responses; the
  // stored artwork column is kept for backward compatibility.
  @Column({ name: 'cover_id', type: 'uuid', nullable: true })
  coverId?: string | null;

  @ManyToOne(() => CoverEntity, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cover_id' })
  cover?: Relation<CoverEntity> | null;

  @Column({ name: 'book', type: 'varchar', nullable: true })
  book?: string;

  @Column({ name: 'chapter', type: 'json', nullable: true })
  chapter?: number | number[];

  @Column({ name: 'verse', type: 'json', nullable: true })
  verse?: number | number[] | (number | number[])[];

  /**
   * Audio duration in whole seconds. Nullable: existing rows get the value
   * from the duration backfill, and only a readable audio header can provide
   * it.
   */
  @Column({ name: 'duration', type: 'integer', nullable: true })
  duration?: number | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @OneToMany(() => PlaylistSermonJoinEntity, (join) => join.sermon, {
    cascade: true,
  })
  playlistJoins: PlaylistSermonJoinEntity[];

  @OneToMany(() => SermonPreacherJoinEntity, (join) => join.sermon)
  preacherJoins: SermonPreacherJoinEntity[];
}
