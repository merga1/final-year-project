import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
} from 'typeorm';

export type PipelineStatus = 'operational' | 'leaking' | 'isolated' | 'maintenance';
export type PipelineTier = 'main' | 'secondary' | 'service_lateral';

@Entity('distribution_pipelines')
@Index('IDX_pipelines_zone', ['operationalZone'])
@Index('IDX_pipelines_code', ['code'], { unique: true })
@Index('IDX_pipelines_tier', ['pipelineTier'])
@Index('IDX_pipelines_meter', ['connectedMeterId'])
export class DistributionPipeline {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 48 })
  code: string;

  @Column({ type: 'varchar', length: 24, default: 'main' })
  pipelineTier: PipelineTier;

  @Column({ type: 'varchar', length: 64, nullable: true })
  connectedMeterId: string | null;

  @Column({ type: 'varchar', length: 64, nullable: true })
  connectedDeviceId: string | null;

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

  /** Street junction [lat, lng] where an off-road service lateral branches from the road main. */
  @Column({ type: 'simple-json', nullable: true })
  roadAnchorPoint: [number, number] | null;

  @Column({ default: false })
  routedOnRoad: boolean;

  @Column({ type: 'varchar', length: 24, default: 'operational' })
  status: PipelineStatus;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn()
  createdAt: Date;

  @UpdateDateColumn()
  updatedAt: Date;
}
