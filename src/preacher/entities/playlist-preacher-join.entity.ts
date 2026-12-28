import {
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Relation,
} from 'typeorm';
import { PreacherEntity } from './preacher.entity';
import { PlaylistEntity } from 'src/playlist/entities/playlist.entity';

@Entity('playlist_preacher')
export class PlaylistPreacherJoinEntity {
  @PrimaryColumn({ name: 'playlist_id', type: 'uuid' })
  playlistId: string;

  @PrimaryColumn({ name: 'preacher_id', type: 'uuid' })
  preacherId: string;

  @ManyToOne(() => PlaylistEntity, (playlist) => playlist.preacherJoins, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'playlist_id' })
  playlist: Relation<PlaylistEntity>;

  @ManyToOne(() => PreacherEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'preacher_id' })
  preacher: Relation<PreacherEntity>;
}
