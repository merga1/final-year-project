import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type AnomalyRuleType =
  | 'daily_spike'
  | 'inactive_hours_flow'
  | 'night_consumption'
  | 'continuous_flow_duration'
  | 'sudden_surge'
  | 'suspicious_reading';

export type AnomalyRuleSeverity = 'info' | 'warning' | 'critical';

@Entity('anomaly_rules')
@Index('IDX_anomaly_rules_type_cat', ['ruleType', 'customerCategory'])
export class AnomalyRule {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 64, unique: true })
  code: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  customerCategory: string | null;

  @Column({ type: 'varchar', length: 48 })
  ruleType: AnomalyRuleType;

  @Column({ type: 'simple-json' })
  config: Record<string, any>;

  @Column({ type: 'varchar', length: 16, default: 'warning' })
  severity: AnomalyRuleSeverity;

  @Column({ default: true })
  isEnabled: boolean;

  @Column({ type: 'varchar', nullable: true })
  updatedBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
