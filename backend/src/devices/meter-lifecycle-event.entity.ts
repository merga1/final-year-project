import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type MeterLifecycleEventType =
  | 'inventory'
  | 'assigned'
  | 'installed'
  | 'activated'
  | 'calibrated'
  | 'fault'
  | 'repaired'
  | 'replaced'
  | 'decommissioned';

@Entity('meter_lifecycle_events')
@Index('IDX_lifecycle_device_occurred', ['deviceId', 'occurredAt'])
@Index('IDX_lifecycle_meter_occurred', ['meterId', 'occurredAt'])
export class MeterLifecycleEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  deviceId: string;

  @Column({ type: 'varchar', length: 64 })
  meterId: string;

  @Column({ type: 'varchar', length: 32 })
  eventType: MeterLifecycleEventType;

  @Column({ type: 'varchar', nullable: true })
  ticketId: string | null;

  @Column({ type: 'varchar', nullable: true })
  technicianId: string | null;

  @Column({ type: 'real', nullable: true })
  finalReadingLiters: number | null;

  @Column({ type: 'varchar', nullable: true })
  newDeviceId: string | null;

  @Column({ type: 'varchar', nullable: true })
  newMeterId: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', nullable: true })
  recordedBy: string | null;

  @Column({ type: getTimestampColumnType() })
  occurredAt: Date;

  @CreateDateColumn()
  createdAt: Date;
}
