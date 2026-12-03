import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type WaterSourceType =
  | 'reservoir_raw'
  | 'borehole'
  | 'treatment_plant'
  | 'spring'
  | 'other';

export type WaterSourceStatus = 'operational' | 'maintenance' | 'offline';

@Entity('water_sources')
@Index('IDX_water_sources_zone', ['operationalZone'])
export class WaterSource {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 32, default: 'other' })
  sourceType: WaterSourceType;

  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'real', nullable: true })
  latitude: number | null;

  @Column({ type: 'real', nullable: true })
  longitude: number | null;

  @Column({ type: 'real', nullable: true })
  designCapacityLitersPerDay: number | null;

  @Column({ type: 'varchar', length: 24, default: 'operational' })
  status: WaterSourceStatus;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
