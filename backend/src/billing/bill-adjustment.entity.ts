import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type BillAdjustmentType = 'credit' | 'debit' | 'reconciliation';

@Entity('bill_adjustments')
@Index('IDX_bill_adjustments_bill', ['billId', 'createdAt'])
export class BillAdjustment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  billId: string;

  @Column({ type: 'varchar', length: 24 })
  type: BillAdjustmentType;

  @Column({ type: 'real' })
  amountEtb: number;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', nullable: true })
  approvedById: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
