import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type InventoryCategory =
  | 'meter'
  | 'valve'
  | 'pipe'
  | 'fitting'
  | 'sensor'
  | 'seal'
  | 'other';

@Entity('inventory_items')
@Index('UQ_inventory_items_sku', ['sku'], { unique: true })
@Index('IDX_inventory_items_category', ['category'])
export class InventoryItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64 })
  sku: string;

  @Column({ type: 'varchar', length: 160 })
  name: string;

  @Column({ type: 'varchar', length: 24, default: 'other' })
  category: InventoryCategory;

  @Column({ type: 'varchar', length: 24, default: 'ea' })
  unit: string;

  @Column({ type: 'integer', default: 0 })
  quantityOnHand: number;

  @Column({ type: 'integer', default: 5 })
  reorderThreshold: number;

  @Column({ type: 'real', default: 0 })
  unitCostEtb: number;

  @Column({ type: 'varchar', length: 64, nullable: true })
  locationBin: string | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
