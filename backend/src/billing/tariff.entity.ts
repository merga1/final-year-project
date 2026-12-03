import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

@Entity('tariffs')
@Index('IDX_tariffs_category_active', ['customerCategory', 'isActive'])
export class Tariff {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  /** residential | commercial | industrial | institutional | configurable category */
  @Column({ type: 'varchar', length: 32, default: 'residential' })
  customerCategory: string;

  @Column({ type: 'real', default: 0 })
  fixedMonthlyChargeEtb: number;

  @Column({ type: 'varchar', length: 8, default: 'ETB' })
  currency: string;

  @Column({ type: 'varchar', length: 64 })
  effectiveFrom: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  effectiveTo: string | null;

  @Column({ default: true })
  isActive: boolean;

  @Column({ type: 'integer', default: 1 })
  version: number;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}

@Entity('tariff_blocks')
@Index('IDX_tariff_blocks_tariff_order', ['tariffId', 'blockOrder'])
export class TariffBlock {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  tariffId: string;

  @Column({ type: 'integer', default: 1 })
  blockOrder: number;

  @Column({ type: 'real', default: 0 })
  minLiters: number;

  @Column({ type: 'real', nullable: true })
  maxLiters: number | null;

  @Column({ type: 'real' })
  ratePerUnitEtb: number;

  /** Billing unit size in liters (e.g., 100 for per-100L, 1000 for per-m3). */
  @Column({ type: 'real', default: 100 })
  unitSizeLiters: number;

  @CreateDateColumn()
  createdAt: Date;
}
