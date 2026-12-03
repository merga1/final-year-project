import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

@Entity('device_readings')
@Index('IDX_device_readings_meter_ts', ['meterId', 'timestamp'])
@Index('IDX_device_readings_device_ts', ['deviceId', 'timestamp'])
export class DeviceReading {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  deviceId: string;

  @Column()
  meterId: string;

  @Column({ type: 'real', default: 0 })
  flowRateLpm: number;

  @Column({ type: 'real', default: 0 })
  totalUsageLiters: number;

  @Column({ type: 'real', default: 0 })
  turbidityNtu: number;

  @Column({ type: 'real', nullable: true })
  ph: number | null;

  @Column({ type: 'real', nullable: true })
  conductivityUsCm: number | null;

  @Column({ type: 'real', nullable: true })
  residualChlorineMgL: number | null;

  @Column({ type: 'real', nullable: true })
  temperatureC: number | null;

  @Column({ default: 'OPEN' })
  valveState: string;

  @Column({ default: 'ONLINE' })
  connectivity: string;

  @Column({ type: 'real', default: 100 })
  batteryPercent: number;

  @Column({ type: 'integer', nullable: true })
  sequenceNumber: number | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  deviceTimestamp: Date | null;

  @Column({ default: false })
  isSimulated: boolean;

  @Column({ default: false })
  isSuspicious: boolean;

  @Column({ type: 'simple-json', nullable: true })
  anomalyFlags: string[] | null;

  @CreateDateColumn()
  timestamp: Date;
}
