import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type NotificationChannel = 'in_app' | 'push' | 'sms' | 'email';
export type DeliveryStatus = 'pending' | 'sent' | 'failed' | 'skipped';

@Entity('notification_deliveries')
@Index('IDX_notif_deliveries_notif', ['notificationId'])
@Index('IDX_notif_deliveries_status', ['status', 'createdAt'])
export class NotificationDelivery {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  notificationId: string | null;

  @Column({ type: 'varchar', length: 64 })
  userId: string;

  @Column({ type: 'varchar', length: 24, default: 'customer' })
  audience: string;

  @Column({ type: 'varchar', length: 16 })
  channel: NotificationChannel;

  @Column({ type: 'varchar', nullable: true })
  recipient: string | null;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status: DeliveryStatus;

  @Column({ type: 'varchar', nullable: true })
  providerRef: string | null;

  @Column({ type: 'integer', default: 0 })
  attempts: number;

  @Column({ type: 'text', nullable: true })
  lastError: string | null;

  @Column({ type: 'simple-json', nullable: true })
  payloadSnapshot: Record<string, any> | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  sentAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
