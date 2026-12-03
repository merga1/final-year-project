import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type BillStatus = 'pending' | 'paid' | 'overdue' | 'cancelled' | 'disputed';

export interface TariffSnapshot {
  tariffId: string | null;
  name: string;
  customerCategory: string;
  version: number;
  fixedMonthlyChargeEtb: number;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  blocks: Array<{
    blockOrder: number;
    minLiters: number;
    maxLiters: number | null;
    ratePerUnitEtb: number;
    unitSizeLiters: number;
    billableLiters: number;
    subtotalEtb: number;
  }>;
}

@Entity('bills')
@Index('UQ_bills_customer_billing_period', ['customerId', 'billingPeriod'], { unique: true })
@Index('IDX_bills_customer_status', ['customerId', 'status'])
export class Bill {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  customerId: string;

  @Column({ nullable: true })
  customerName: string;

  /** Canonical normalized period key (e.g. "2026-08" or "2026-08-01..2026-08-15"). */
  @Column({ type: 'varchar', length: 64, nullable: true })
  billingPeriod: string | null;

  @Column({ type: 'varchar', nullable: true })
  tariffId: string | null;

  @Column({ type: 'simple-json', nullable: true })
  tariffSnapshot: TariffSnapshot | null;

  @Column({ type: 'real', default: 0 })
  previousReading: number;

  @Column({ type: 'real', default: 0 })
  currentReading: number;

  @Column({ type: 'real', default: 0 })
  replacedMeterRolloverLiters: number;

  @Column({ type: 'real' })
  usageLiters: number;

  @Column({ type: 'real', default: 0 })
  fixedChargeEtb: number;

  @Column({ type: 'real', default: 0 })
  consumptionChargeEtb: number;

  @Column({ type: 'real', default: 0 })
  adjustmentEtb: number;

  @Column({ type: 'real' })
  amountEtb: number;

  @Column({ type: 'real', default: 5 })
  rate: number;

  @Column({ default: false })
  isEstimated: boolean;

  @Column({ type: 'varchar', nullable: true })
  estimationReason: string | null;

  @Column({ default: 'pending' })
  status: BillStatus;

  @Column({ type: 'varchar', length: 64 })
  periodStart: string;

  @Column({ type: 'varchar', length: 64 })
  periodEnd: string;

  @Column({ type: 'varchar', length: 64 })
  dueDate: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  graceUntil: string | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  paidAt: Date | null;

  @CreateDateColumn()
  createdAt: Date;
}
