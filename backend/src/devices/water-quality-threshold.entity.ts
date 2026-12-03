import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';

export type WaterQualityParameter =
  | 'turbidityNtu'
  | 'ph'
  | 'conductivityUsCm'
  | 'residualChlorineMgL'
  | 'temperatureC';

@Entity('water_quality_thresholds')
export class WaterQualityThreshold {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 40, unique: true })
  parameter: WaterQualityParameter;

  @Column({ type: 'varchar', length: 24 })
  unit: string;

  @Column({ type: 'real', nullable: true })
  warningMin: number | null;

  @Column({ type: 'real', nullable: true })
  warningMax: number | null;

  @Column({ type: 'real', nullable: true })
  criticalMin: number | null;

  @Column({ type: 'real', nullable: true })
  criticalMax: number | null;

  @Column({ default: true })
  isEnabled: boolean;

  @Column({ type: 'varchar', nullable: true })
  updatedBy: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
