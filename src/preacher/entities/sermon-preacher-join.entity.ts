import {
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Relation,
} from 'typeorm';
import { PreacherEntity } from './preacher.entity';
import { SermonEntity } from 'src/sermon/entities/sermon.entity';

@Entity('sermon_preacher')
export class SermonPreacherJoinEntity {
  @PrimaryColumn({ name: 'sermon_id', type: 'uuid' })
  sermonId: string;

  @PrimaryColumn({ name: 'preacher_id', type: 'uuid' })
  preacherId: string;

  @ManyToOne(() => SermonEntity, (sermon) => sermon.preacherJoins, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'sermon_id' })
  sermon: Relation<SermonEntity>;

  @ManyToOne(() => PreacherEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'preacher_id' })
  preacher: Relation<PreacherEntity>;
}
