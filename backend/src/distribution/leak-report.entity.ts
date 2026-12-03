import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type LeakSeverity = 'low' | 'medium' | 'high' | 'critical';
export type LeakStatus = 'reported' | 'verified' | 'repaired';

@Entity('leak_reports')
@Index('IDX_leak_reports_status', ['status', 'reportedAt'])
@Index('IDX_leak_reports_zone', ['operationalZone'])
export class LeakReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  pipelineId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  deviceId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ticketId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'real' })
  latitude: number;

  @Column({ type: 'real' })
  longitude: number;

  @Column({ type: 'varchar', length: 16, default: 'medium' })
  severity: LeakSeverity;

  @Column({ type: 'real', nullable: true })
  estimatedLossLitersPerHour: number | null;

  @Column({ type: 'varchar', length: 16, default: 'reported' })
  status: LeakStatus;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: getTimestampColumnType() })
  reportedAt: Date;

  @Column({ type: getTimestampColumnType(), nullable: true })
  repairedAt: Date | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  reportedById: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
