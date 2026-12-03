import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type PumpStatus = 'running' | 'standby' | 'fault' | 'maintenance';
export type PumpType = 'booster' | 'transfer' | 'well' | 'other';

@Entity('pumps')
@Index('IDX_pumps_zone', ['operationalZone'])
@Index('IDX_pumps_status', ['status'])
export class Pump {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 24, default: 'other' })
  pumpType: PumpType;

  @Column({ type: 'varchar', length: 64, nullable: true })
  sourceId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  reservoirId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'real', nullable: true })
  latitude: number | null;

  @Column({ type: 'real', nullable: true })
  longitude: number | null;

  @Column({ type: 'varchar', length: 24, default: 'standby' })
  status: PumpStatus;

  @Column({ type: 'real', nullable: true })
  ratedFlowLpm: number | null;

  @Column({ type: 'real', nullable: true })
  powerKw: number | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lastTelemetryAt: Date | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
