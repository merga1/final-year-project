import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type LevelEntryMode = 'manual' | 'telemetry';

@Entity('reservoir_level_logs')
@Index('IDX_reservoir_level_logs_res_time', ['reservoirId', 'recordedAt'])
export class ReservoirLevelLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  reservoirId: string;

  @Column({ type: 'real' })
  levelLiters: number;

  @Column({ type: 'real' })
  percentFull: number;

  @Column({ type: 'varchar', length: 16, default: 'manual' })
  entryMode: LevelEntryMode;

  @Column({ type: 'varchar', length: 64, nullable: true })
  recordedById: string | null;

  @Column({ type: getTimestampColumnType() })
  recordedAt: Date;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
