import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type VolumeEntryMode = 'manual' | 'telemetry';

@Entity('water_source_logs')
@Index('IDX_water_source_logs_source_period', ['sourceId', 'periodStart'])
export class WaterSourceLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  sourceId: string;

  @Column({ type: 'real' })
  volumeSuppliedLiters: number;

  @Column({ type: getTimestampColumnType() })
  periodStart: Date;

  @Column({ type: getTimestampColumnType() })
  periodEnd: Date;

  @Column({ type: 'varchar', length: 16, default: 'manual' })
  entryMode: VolumeEntryMode;

  @Column({ type: 'varchar', length: 64, nullable: true })
  recordedById: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
