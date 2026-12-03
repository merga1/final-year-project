import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type ReservoirStatus = 'operational' | 'maintenance' | 'offline' | 'low' | 'overflow';

@Entity('reservoirs')
@Index('IDX_reservoirs_zone', ['operationalZone'])
export class Reservoir {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'real', nullable: true })
  latitude: number | null;

  @Column({ type: 'real', nullable: true })
  longitude: number | null;

  @Column({ type: 'real' })
  maxCapacityLiters: number;

  @Column({ type: 'real', default: 0 })
  currentLevelLiters: number;

  @Column({ type: 'real', default: 20 })
  lowThresholdPct: number;

  @Column({ type: 'real', default: 95 })
  overflowThresholdPct: number;

  @Column({ type: 'varchar', length: 24, default: 'operational' })
  status: ReservoirStatus;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
