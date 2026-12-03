import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type ValveCommandStatus =
  | 'pending'
  | 'dispatched'
  | 'acknowledged'
  | 'failed'
  | 'timed_out'
  | 'cancelled'
  | 'confirmed';

export type ExecutionTarget = 'HARDWARE' | 'SIMULATOR';

@Entity('valve_commands')
@Index('IDX_valve_commands_meter_status_created', ['meterId', 'status', 'createdAt'])
@Index('IDX_valve_commands_customer', ['customerId'])
export class ValveCommand {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  customerId: string;

  @Column()
  meterId: string;

  @Column()
  requestedState: 'OPEN' | 'CLOSED';

  @Column({ default: 'pending' })
  status: ValveCommandStatus;

  @Column({ type: 'varchar', nullable: true })
  requestedById: string | null;

  @Column({ type: 'varchar', length: 32, nullable: true })
  requestedByRole: string | null;

  @Column({ type: 'varchar', length: 16, default: 'HARDWARE' })
  executionTarget: ExecutionTarget;

  @Column({ type: getTimestampColumnType(), nullable: true })
  dispatchedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  acknowledgedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  confirmedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  expiresAt: Date | null;

  @Column({ default: 0 })
  retryCount: number;

  @Column({ default: 3 })
  maxRetries: number;

  @Column({ type: 'text', nullable: true })
  failureReason: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
