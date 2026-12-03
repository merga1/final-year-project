import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type Connectivity = 'ONLINE' | 'OFFLINE' | 'WARNING';
export type ValveState = 'OPEN' | 'CLOSED';
export type MeterLifecycleState =
  | 'inventory'
  | 'assigned'
  | 'active'
  | 'maintenance'
  | 'replaced'
  | 'decommissioned';

@Entity('devices')
@Index('IDX_devices_customer', ['customerId'])
@Index('IDX_devices_zone', ['zone'])
export class Device {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ unique: true })
  meterId: string;

  @Column({ nullable: true })
  customerId: string;

  @Column({ default: 'Zone A' })
  zone: string;

  @Column({ default: 'ONLINE' })
  connectivity: Connectivity;

  @Column({ default: 'OPEN' })
  valveState: ValveState;

  @Column({ type: 'varchar', length: 32, default: 'active' })
  lifecycleState: MeterLifecycleState;

  @Column({ type: 'real', default: 100 })
  batteryPercent: number;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lastSeenAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lastValveAckAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  installedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  lastCalibratedAt: Date | null;

  @Column({ type: 'varchar', nullable: true })
  replacedByDeviceId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  hardwareModel: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  simNumber: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  firmwareVersion: string | null;

  /** True when the latest telemetry/credentials belong to a simulated meter rather than field hardware. */
  @Column({ default: false })
  isSimulated: boolean;

  /** GPS coordinates set by the technician on-site. */
  @Column({ type: 'real', nullable: true })
  latitude: number | null;

  @Column({ type: 'real', nullable: true })
  longitude: number | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
