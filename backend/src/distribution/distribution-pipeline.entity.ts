import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type PipelineStatus = 'operational' | 'leaking' | 'isolated' | 'maintenance';

@Entity('distribution_pipelines')
@Index('IDX_pipelines_zone', ['operationalZone'])
@Index('IDX_pipelines_code', ['code'], { unique: true })
export class DistributionPipeline {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 48 })
  code: string;

  @Column({ type: 'varchar', length: 64, nullable: true })
  operationalZone: string | null;

  @Column({ type: 'varchar', length: 48, nullable: true })
  material: string | null;

  @Column({ type: 'real', nullable: true })
  diameterMm: number | null;

  @Column({ type: 'real', nullable: true })
  lengthMeters: number | null;

  /** Ordered [lat, lng] pairs forming the pipeline polyline. */
  @Column({ type: 'simple-json' })
  pathCoordinates: Array<[number, number]>;

  @Column({ type: 'varchar', length: 24, default: 'operational' })
  status: PipelineStatus;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
