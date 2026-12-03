import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';

export type InventoryTransactionType =
  | 'restock'
  | 'issue_ticket'
  | 'issue_pump'
  | 'adjustment'
  | 'return';

@Entity('inventory_transactions')
@Index('IDX_inventory_tx_item_created', ['itemId', 'createdAt'])
@Index('IDX_inventory_tx_ticket', ['ticketId'])
export class InventoryTransaction {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  itemId: string;

  @Column({ type: 'varchar', length: 24 })
  transactionType: InventoryTransactionType;

  /** Positive for restock/return; negative for issues; signed for adjustments. */
  @Column({ type: 'integer' })
  quantityDelta: number;

  @Column({ type: 'integer' })
  quantityAfter: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  ticketId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  pumpMaintenanceId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  performedById: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
