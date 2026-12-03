import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type TechnicianStatus = 'on_duty' | 'off_duty' | 'on_leave';

@Entity('technicians')
@Index('IDX_technicians_status_account', ['status', 'accountStatus'])
export class Technician {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  @Column({ nullable: true })
  firstName: string;

  @Column({ nullable: true })
  lastName: string;

  @Column({ unique: true })
  email: string;

  @Column({ nullable: true, select: false })
  passwordHash: string;

  @Column({ default: 'active' })
  accountStatus: 'active' | 'suspended' | 'pending';

  @Column({ nullable: true })
  phone: string;

  @Column({ nullable: true })
  hireDate: string;

  @Column({ nullable: true })
  address: string;

  @Column({ default: 'No specialization' })
  specialization: string;

  @Column({ nullable: true })
  qualifications: string;

  @Column({ default: 'Zone A' })
  zone: string;

  @Column({ default: 'on_duty' })
  status: TechnicianStatus;

  @Column({ default: 0 })
  currentJobCount: number;

  @Column({ default: 0 })
  completedRepairs: number;

  /** True when the account was just created by an admin and the technician
   *  has never changed their password. The mobile app shows a forced
   *  change-password dialog on first login. */
  @Column({ default: true })
  mustChangePassword: boolean;

  @Column({ default: 0 })
  failedLoginAttempts: number;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lockedUntil: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
