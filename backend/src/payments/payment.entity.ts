import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type PaymentStatus =
  | 'pending'
  | 'processing'
  | 'verified'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'disputed';

export type PaymentMethod =
  | 'chapa'
  | 'telebirr'
  | 'cbe_birr'
  | 'bank_transfer'
  | 'mobile_payment'
  | 'cash';

@Entity('payments')
@Index('IDX_payments_customer_created', ['customerId', 'createdAt'])
@Index('IDX_payments_bill', ['billId'])
@Index('IDX_payments_reference', ['reference'])
@Index('UQ_payments_tx_ref', ['txRef'], { unique: true })
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', nullable: true })
  billId: string | null;

  @Column()
  customerId: string;

  @Column()
  customerName: string;

  @Column({ type: 'real' })
  amount: number;

  @Column({ type: 'real', nullable: true })
  expectedAmountEtb: number | null;

  @Column({ type: 'real', nullable: true })
  paidAmountEtb: number | null;

  @Column({ type: 'varchar', length: 8, default: 'ETB' })
  currency: string;

  @Column({ default: 'chapa' })
  method: PaymentMethod;

  @Column({ nullable: true })
  reference: string;

  @Column({ type: 'varchar', length: 96, nullable: true })
  txRef: string | null;

  @Column({ type: 'varchar', length: 96, nullable: true })
  gatewayRef: string | null;

  @Column({ type: 'varchar', length: 96, unique: true, nullable: true })
  idempotencyKey: string | null;

  @Column({ type: 'text', nullable: true })
  checkoutUrl: string | null;

  @Column({ default: 'pending' })
  status: PaymentStatus;

  @Column({ type: getTimestampColumnType(), nullable: true })
  verifiedAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  expiresAt: Date | null;

  @Column({ type: getTimestampColumnType(), nullable: true })
  refundedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  failureReason: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
