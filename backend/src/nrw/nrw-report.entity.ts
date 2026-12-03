import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
} from 'typeorm';
import { getTimestampColumnType } from '../config/env';

export type NrwPeriodType = 'monthly' | 'yearly';

@Entity('nrw_reports')
@Index('UQ_nrw_reports_period_zone', ['periodType', 'periodKey', 'operationalZone'], {
  unique: true,
})
@Index('IDX_nrw_reports_period', ['periodType', 'periodKey'])
export class NrwReport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 16 })
  periodType: NrwPeriodType;

  /** `YYYY-MM` for monthly, `YYYY` for yearly. */
  @Column({ type: 'varchar', length: 16 })
  periodKey: string;

  /** Null = utility-wide aggregate. */
  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'real', default: 0 })
  systemInputLiters: number;

  @Column({ type: 'real', default: 0 })
  billedAuthorizedLiters: number;

  @Column({ type: 'real', default: 0 })
  unbilledAuthorizedLiters: number;

  @Column({ type: 'real', default: 0 })
  apparentLossesLiters: number;

  @Column({ type: 'real', default: 0 })
  physicalLossesLiters: number;

  @Column({ type: 'real', default: 0 })
  nrwLiters: number;

  @Column({ type: 'real', default: 0 })
  nrwPercentage: number;

  @Column({ type: getTimestampColumnType() })
  calculatedAt: Date;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  calculatedById: string | null;

  @CreateDateColumn()
  createdAt: Date;
}
