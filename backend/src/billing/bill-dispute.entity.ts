import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type BillDisputeStatus = 'open' | 'under_review' | 'resolved' | 'rejected';

@Entity('bill_disputes')
@Index('IDX_bill_disputes_bill_status', ['billId', 'status'])
@Index('IDX_bill_disputes_customer', ['customerId', 'createdAt'])
export class BillDispute {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  billId: string;

  @Column()
  customerId: string;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', length: 24, default: 'open' })
  status: BillDisputeStatus;

  @Column({ type: 'text', nullable: true })
  resolutionNotes: string | null;

  @Column({ type: 'varchar', nullable: true })
  resolvedById: string | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  resolvedAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
