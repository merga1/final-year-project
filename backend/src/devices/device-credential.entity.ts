import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type DeviceCredentialStatus = 'active' | 'revoked';

@Entity('device_credentials')
@Index('IDX_device_credentials_meter_status', ['meterId', 'status'])
@Index('IDX_device_credentials_device', ['deviceId'])
export class DeviceCredential {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  deviceId: string;

  @Column()
  meterId: string;

  @Column({ type: 'varchar', length: 16 })
  keyPrefix: string;

  @Column({ select: false })
  secretHash: string;

  @Column({ default: 'active' })
  status: DeviceCredentialStatus;

  /** Distinguishes simulator/test credentials from physical hardware credentials. */
  @Column({ default: false })
  isSimulated: boolean;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lastUsedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  rotatedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
