import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

@Entity('pump_maintenance_logs')
@Index('IDX_pump_maint_pump_time', ['pumpId', 'performedAt'])
export class PumpMaintenanceLog {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  pumpId: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ticketId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  technicianId: string | null;

  @Column({ type: 'varchar', length: 48 })
  maintenanceType: string;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ type: 'real', nullable: true })
  costEtb: number | null;

  @Column({ type: getTimestampColumnType() })
  performedAt: Date;

  @Column({ type: 'varchar', length: 64, nullable: true })
  recordedById: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
