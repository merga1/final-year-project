import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type AlertSeverity = 'critical' | 'warning' | 'info';
export type AlertType =
  | 'WATER_QUALITY'
  | 'HIGH_USAGE'
  | 'POSSIBLE_LEAK'
  | 'SUSPICIOUS_READING'
  | 'DEVICE_OFFLINE'
  | 'VALVE_FAULT'
  | 'LOW_BATTERY';

@Entity('alerts')
@Index('IDX_alerts_meter_created', ['meterId', 'createdAt'])
@Index('IDX_alerts_device_ack', ['deviceId', 'acknowledged'])
@Index('IDX_alerts_customer_ack', ['customerId', 'acknowledged'])
export class Alert {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  deviceId: string;

  @Column()
  meterId: string;

  @Column({ type: 'varchar', nullable: true })
  customerId: string | null;

  @Column()
  type: AlertType;

  @Column({ type: 'varchar', nullable: true })
  category: string | null;

  @Column({ type: 'varchar', nullable: true })
  ruleCode: string | null;

  @Column()
  message: string;

  @Column({ type: 'text', nullable: true })
  detectionReason: string | null;

  @Column({ default: 'warning' })
  severity: AlertSeverity;

  @Column({ default: false })
  acknowledged: boolean;

  @Column({ nullable: true })
  acknowledgedBy: string;

  @Column({ type: getTimestampColumnType(), nullable: true })
  acknowledgedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  escalatedTicketId: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
