import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { NotificationAudience } from './notification.entity';

@Entity('notification_preferences')
@Index('UQ_notif_pref_user_role', ['userId', 'role'], { unique: true })
export class NotificationPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  userId: string;

  @Column({ type: 'varchar', length: 24, default: 'customer' })
  role: NotificationAudience;

  @Column({ default: true })
  inAppEnabled: boolean;

  @Column({ default: true })
  pushEnabled: boolean;

  @Column({ default: false })
  smsEnabled: boolean;

  @Column({ default: false })
  emailEnabled: boolean;

  /** UTC quiet window HH:MM (24-hour), e.g. '22:00' to '06:00'. */
  @Column({ type: 'varchar', length: 5, nullable: true })
  quietHoursStart: string | null;

  @Column({ type: 'varchar', length: 5, nullable: true })
  quietHoursEnd: string | null;

  @Column({ type: 'varchar', length: 512, nullable: true })
  devicePushToken: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
