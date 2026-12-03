import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type AccountStatus = 'active' | 'suspended' | 'pending';

@Entity('customers')
@Index('IDX_customers_zone_status', ['zone', 'accountStatus'])
export class Customer {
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

  @Column({ select: false })
  passwordHash: string;

  @Column({ nullable: true })
  dateOfBirth: string;

  @Column({ nullable: true })
  address: string;

  @Column({ unique: true, nullable: true })
  meterId: string;

  @Column({ default: 'Zone A' })
  zone: string;

  @Column({ type: 'varchar', length: 32, default: 'residential' })
  category: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone: string | null;

  @Column({ default: 'customer' })
  role: string;

  @Column({ default: 'active' })
  accountStatus: AccountStatus;

  @Column({ default: 0 })
  failedLoginAttempts: number;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lockedUntil: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
