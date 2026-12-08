import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { RoadRoutedPipelinesAndLaterals1710000015000 } from '../database/migrations/1710000015000-RoadRoutedPipelinesAndLaterals';
import { WaterSource, WaterSourceStatus, WaterSourceType } from './water-source.entity';
import { WaterSourceLog, VolumeEntryMode } from './water-source-log.entity';
import { Reservoir, ReservoirStatus } from './reservoir.entity';
import { ReservoirLevelLog, LevelEntryMode } from './reservoir-level-log.entity';
import { Pump, PumpStatus, PumpType } from './pump.entity';
import { PumpMaintenanceLog } from './pump-maintenance-log.entity';
import { DistributionPipeline, PipelineStatus, PipelineTier } from './distribution-pipeline.entity';
import { LeakReport, LeakSeverity, LeakStatus } from './leak-report.entity';
import { Device } from '../devices/device.entity';
import { AlertsService } from '../alerts/alerts.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';
import {
  LatLng,
  PlottedNodeInput,
  polylineLengthMeters,
  RoadRoutingService,
  RoutedPipelineSegment,
} from './road-routing.service';

function asDate(value: any, field: string): Date {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) {
    throw new BadRequestException(`Invalid date for ${field}`);
  }
  return d;
}

function deriveReservoirStatus(
  levelLiters: number,
  maxCapacityLiters: number,
  lowThresholdPct: number,
  overflowThresholdPct: number,
  baseStatus?: ReservoirStatus,
): ReservoirStatus {
  if (baseStatus === 'maintenance' || baseStatus === 'offline') return baseStatus;
  if (!maxCapacityLiters || maxCapacityLiters <= 0) return 'operational';
  const pct = (levelLiters / maxCapacityLiters) * 100;
  if (pct >= overflowThresholdPct) return 'overflow';
  if (pct <= lowThresholdPct) return 'low';
  return 'operational';
}

@Injectable()
export class DistributionService {
  private readonly logger = new Logger(DistributionService.name);
  private pipelineSchemaChecked = false;

  constructor(
    @InjectRepository(WaterSource) private readonly sourceRepo: Repository<WaterSource>,
    @InjectRepository(WaterSourceLog) private readonly sourceLogRepo: Repository<WaterSourceLog>,
    @InjectRepository(Reservoir) private readonly reservoirRepo: Repository<Reservoir>,
    @InjectRepository(ReservoirLevelLog) private readonly levelLogRepo: Repository<ReservoirLevelLog>,
    @InjectRepository(Pump) private readonly pumpRepo: Repository<Pump>,
    @InjectRepository(PumpMaintenanceLog) private readonly pumpMaintRepo: Repository<PumpMaintenanceLog>,
    @InjectRepository(DistributionPipeline) private readonly pipelineRepo: Repository<DistributionPipeline>,
    @InjectRepository(LeakReport) private readonly leakRepo: Repository<LeakReport>,
    @Optional() @InjectRepository(Device) private readonly deviceRepo?: Repository<Device>,
    @Optional() private readonly roadRouting?: RoadRoutingService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly alertsService?: AlertsService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  // ── Overview ──────────────────────────────────────────────────────────────

  async getOverview() {
    const [sources, reservoirs, pumps, pipelines, openLeaks] = await Promise.all([
      this.sourceRepo.count(),
      this.reservoirRepo.find(),
      this.pumpRepo.find(),
      this.pipelineRepo.count(),
      this.leakRepo.count({ where: { status: 'reported' as LeakStatus } }),
    ]);
    const verifiedLeaks = await this.leakRepo.count({ where: { status: 'verified' as LeakStatus } });
    return {
      sources,
      reservoirs: reservoirs.length,
      reservoirsLow: reservoirs.filter((r) => r.status === 'low').length,
      reservoirsOverflow: reservoirs.filter((r) => r.status === 'overflow').length,
      pumps: pumps.length,
      pumpsFault: pumps.filter((p) => p.status === 'fault').length,
      pumpsRunning: pumps.filter((p) => p.status === 'running').length,
      pipelines,
      openLeaks: openLeaks + verifiedLeaks,
    };
  }

  // ── Water Sources ─────────────────────────────────────────────────────────

  listSources() {
    return this.sourceRepo.find({ order: { name: 'ASC' } });
  }

  async getSource(id: string) {
    const source = await this.sourceRepo.findOne({ where: { id } });
    if (!source) throw new NotFoundException('Water source not found');
    const logs = await this.sourceLogRepo.find({
      where: { sourceId: id },
      order: { periodStart: 'DESC' },
      take: 30,
    });
    return { ...source, recentLogs: logs };
  }

  createSource(body: {
    name: string;
    sourceType?: WaterSourceType;
    operationalZone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    designCapacityLitersPerDay?: number | null;
    status?: WaterSourceStatus;
    notes?: string | null;
  }) {
    if (!body?.name?.trim()) throw new BadRequestException('name is required');
    const entity = this.sourceRepo.create({
      name: body.name.trim(),
      sourceType: body.sourceType ?? 'other',
      operationalZone: body.operationalZone?.trim() || null,
      latitude: body.latitude ?? null,
      longitude: body.longitude ?? null,
      designCapacityLitersPerDay: body.designCapacityLitersPerDay ?? null,
      status: body.status ?? 'operational',
      notes: body.notes ?? null,
    });
    return this.sourceRepo.save(entity);
  }

  async updateSource(id: string, body: Partial<WaterSource>) {
    const source = await this.sourceRepo.findOne({ where: { id } });
    if (!source) throw new NotFoundException('Water source not found');
    if (body.name != null) source.name = String(body.name).trim();
    if (body.sourceType != null) source.sourceType = body.sourceType;
    if (body.operationalZone !== undefined) source.operationalZone = body.operationalZone?.trim() || null;
    if (body.latitude !== undefined) source.latitude = body.latitude;
    if (body.longitude !== undefined) source.longitude = body.longitude;
    if (body.designCapacityLitersPerDay !== undefined) {
      source.designCapacityLitersPerDay = body.designCapacityLitersPerDay;
    }
    if (body.status != null) source.status = body.status;
    if (body.notes !== undefined) source.notes = body.notes;
    return this.sourceRepo.save(source);
  }

  async addSourceLog(
    sourceId: string,
    body: {
      volumeSuppliedLiters: number;
      periodStart: string | Date;
      periodEnd: string | Date;
      entryMode?: VolumeEntryMode;
      notes?: string | null;
    },
    recordedById?: string | null,
  ) {
    const source = await this.sourceRepo.findOne({ where: { id: sourceId } });
    if (!source) throw new NotFoundException('Water source not found');
    if (body.volumeSuppliedLiters == null || Number(body.volumeSuppliedLiters) < 0) {
      throw new BadRequestException('volumeSuppliedLiters must be >= 0');
    }
    const log = this.sourceLogRepo.create({
      sourceId,
      volumeSuppliedLiters: Number(body.volumeSuppliedLiters),
      periodStart: asDate(body.periodStart, 'periodStart'),
      periodEnd: asDate(body.periodEnd, 'periodEnd'),
      entryMode: body.entryMode ?? 'manual',
      recordedById: recordedById ?? null,
      notes: body.notes ?? null,
    });
    return this.sourceLogRepo.save(log);
  }

  // ── Reservoirs ────────────────────────────────────────────────────────────

  listReservoirs() {
    return this.reservoirRepo.find({ order: { name: 'ASC' } });
  }

  async getReservoir(id: string) {
    const reservoir = await this.reservoirRepo.findOne({ where: { id } });
    if (!reservoir) throw new NotFoundException('Reservoir not found');
    const logs = await this.levelLogRepo.find({
      where: { reservoirId: id },
      order: { recordedAt: 'DESC' },
      take: 40,
    });
    const pct =
      reservoir.maxCapacityLiters > 0
        ? (reservoir.currentLevelLiters / reservoir.maxCapacityLiters) * 100
        : 0;
    return { ...reservoir, percentFull: Math.round(pct * 10) / 10, recentLogs: logs };
  }

  createReservoir(body: {
    name: string;
    operationalZone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    maxCapacityLiters: number;
    currentLevelLiters?: number;
    lowThresholdPct?: number;
    overflowThresholdPct?: number;
    status?: ReservoirStatus;
    notes?: string | null;
  }) {
    if (!body?.name?.trim()) throw new BadRequestException('name is required');
    if (!(Number(body.maxCapacityLiters) > 0)) {
      throw new BadRequestException('maxCapacityLiters must be > 0');
    }
    const level = Number(body.currentLevelLiters ?? 0);
    const low = Number(body.lowThresholdPct ?? 20);
    const overflow = Number(body.overflowThresholdPct ?? 95);
    const entity = this.reservoirRepo.create({
      name: body.name.trim(),
      operationalZone: body.operationalZone?.trim() || null,
      latitude: body.latitude ?? null,
      longitude: body.longitude ?? null,
      maxCapacityLiters: Number(body.maxCapacityLiters),
      currentLevelLiters: level,
      lowThresholdPct: low,
      overflowThresholdPct: overflow,
      status: deriveReservoirStatus(
        level,
        Number(body.maxCapacityLiters),
        low,
        overflow,
        body.status,
      ),
      notes: body.notes ?? null,
    });
    return this.reservoirRepo.save(entity);
  }

  async updateReservoir(id: string, body: Partial<Reservoir>) {
    const reservoir = await this.reservoirRepo.findOne({ where: { id } });
    if (!reservoir) throw new NotFoundException('Reservoir not found');
    if (body.name != null) reservoir.name = String(body.name).trim();
    if (body.operationalZone !== undefined) {
      reservoir.operationalZone = body.operationalZone?.trim() || null;
    }
    if (body.latitude !== undefined) reservoir.latitude = body.latitude;
    if (body.longitude !== undefined) reservoir.longitude = body.longitude;
    if (body.maxCapacityLiters != null) reservoir.maxCapacityLiters = Number(body.maxCapacityLiters);
    if (body.currentLevelLiters != null) reservoir.currentLevelLiters = Number(body.currentLevelLiters);
    if (body.lowThresholdPct != null) reservoir.lowThresholdPct = Number(body.lowThresholdPct);
    if (body.overflowThresholdPct != null) {
      reservoir.overflowThresholdPct = Number(body.overflowThresholdPct);
    }
    if (body.notes !== undefined) reservoir.notes = body.notes;
    if (body.status === 'maintenance' || body.status === 'offline') {
      reservoir.status = body.status;
    } else {
      reservoir.status = deriveReservoirStatus(
        reservoir.currentLevelLiters,
        reservoir.maxCapacityLiters,
        reservoir.lowThresholdPct,
        reservoir.overflowThresholdPct,
        body.status,
      );
    }
    return this.reservoirRepo.save(reservoir);
  }

  async addReservoirLevel(
    reservoirId: string,
    body: {
      levelLiters: number;
      entryMode?: LevelEntryMode;
      recordedAt?: string | Date;
      notes?: string | null;
    },
    recordedById?: string | null,
  ) {
    const reservoir = await this.reservoirRepo.findOne({ where: { id: reservoirId } });
    if (!reservoir) throw new NotFoundException('Reservoir not found');
    const level = Number(body.levelLiters);
    if (!(level >= 0)) throw new BadRequestException('levelLiters must be >= 0');
    const percentFull =
      reservoir.maxCapacityLiters > 0 ? (level / reservoir.maxCapacityLiters) * 100 : 0;

    reservoir.currentLevelLiters = level;
    reservoir.status = deriveReservoirStatus(
      level,
      reservoir.maxCapacityLiters,
      reservoir.lowThresholdPct,
      reservoir.overflowThresholdPct,
      reservoir.status === 'maintenance' || reservoir.status === 'offline'
        ? reservoir.status
        : undefined,
    );
    await this.reservoirRepo.save(reservoir);

    const log = this.levelLogRepo.create({
      reservoirId,
      levelLiters: level,
      percentFull: Math.round(percentFull * 10) / 10,
      entryMode: body.entryMode ?? 'manual',
      recordedById: recordedById ?? null,
      recordedAt: body.recordedAt ? asDate(body.recordedAt, 'recordedAt') : new Date(),
      notes: body.notes ?? null,
    });
    return {
      reservoir,
      log: await this.levelLogRepo.save(log),
      alert:
        reservoir.status === 'low'
          ? { type: 'RESERVOIR_LOW', severity: 'warning', message: `${reservoir.name} level is low (${percentFull.toFixed(1)}%)` }
          : reservoir.status === 'overflow'
            ? { type: 'RESERVOIR_OVERFLOW', severity: 'critical', message: `${reservoir.name} overflow risk (${percentFull.toFixed(1)}%)` }
            : null,
    };
  }

  // ── Pumps ─────────────────────────────────────────────────────────────────

  listPumps() {
    return this.pumpRepo.find({ order: { name: 'ASC' } });
  }

  async getPump(id: string) {
    const pump = await this.pumpRepo.findOne({ where: { id } });
    if (!pump) throw new NotFoundException('Pump not found');
    const logs = await this.pumpMaintRepo.find({
      where: { pumpId: id },
      order: { performedAt: 'DESC' },
      take: 30,
    });
    return { ...pump, maintenanceLogs: logs };
  }

  createPump(body: {
    name: string;
    pumpType?: PumpType;
    sourceId?: string | null;
    reservoirId?: string | null;
    operationalZone?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    status?: PumpStatus;
    ratedFlowLpm?: number | null;
    powerKw?: number | null;
    notes?: string | null;
  }) {
    if (!body?.name?.trim()) throw new BadRequestException('name is required');
    const entity = this.pumpRepo.create({
      name: body.name.trim(),
      pumpType: body.pumpType ?? 'other',
      sourceId: body.sourceId ?? null,
      reservoirId: body.reservoirId ?? null,
      operationalZone: body.operationalZone?.trim() || null,
      latitude: body.latitude ?? null,
      longitude: body.longitude ?? null,
      status: body.status ?? 'standby',
      ratedFlowLpm: body.ratedFlowLpm ?? null,
      powerKw: body.powerKw ?? null,
      lastTelemetryAt: null,
      notes: body.notes ?? null,
    });
    return this.pumpRepo.save(entity);
  }

  async updatePump(id: string, body: Partial<Pump>) {
    const pump = await this.pumpRepo.findOne({ where: { id } });
    if (!pump) throw new NotFoundException('Pump not found');
    if (body.name != null) pump.name = String(body.name).trim();
    if (body.pumpType != null) pump.pumpType = body.pumpType;
    if (body.sourceId !== undefined) pump.sourceId = body.sourceId;
    if (body.reservoirId !== undefined) pump.reservoirId = body.reservoirId;
    if (body.operationalZone !== undefined) {
      pump.operationalZone = body.operationalZone?.trim() || null;
    }
    if (body.latitude !== undefined) pump.latitude = body.latitude;
    if (body.longitude !== undefined) pump.longitude = body.longitude;
    if (body.status != null) {
      pump.status = body.status;
      if (body.status === 'running' || body.status === 'fault') {
        pump.lastTelemetryAt = new Date();
      }
    }
    if (body.ratedFlowLpm !== undefined) pump.ratedFlowLpm = body.ratedFlowLpm;
    if (body.powerKw !== undefined) pump.powerKw = body.powerKw;
    if (body.notes !== undefined) pump.notes = body.notes;
    return this.pumpRepo.save(pump);
  }

  async addPumpMaintenance(
    pumpId: string,
    body: {
      maintenanceType: string;
      description?: string | null;
      costEtb?: number | null;
      performedAt?: string | Date;
      ticketId?: string | null;
      technicianId?: string | null;
      setStatus?: PumpStatus;
    },
    recordedById?: string | null,
  ) {
    const pump = await this.pumpRepo.findOne({ where: { id: pumpId } });
    if (!pump) throw new NotFoundException('Pump not found');
    if (!body?.maintenanceType?.trim()) {
      throw new BadRequestException('maintenanceType is required');
    }
    const log = this.pumpMaintRepo.create({
      pumpId,
      ticketId: body.ticketId ?? null,
      technicianId: body.technicianId ?? null,
      maintenanceType: body.maintenanceType.trim(),
      description: body.description ?? null,
      costEtb: body.costEtb != null ? Number(body.costEtb) : null,
      performedAt: body.performedAt ? asDate(body.performedAt, 'performedAt') : new Date(),
      recordedById: recordedById ?? null,
    });
    const saved = await this.pumpMaintRepo.save(log);
    if (body.setStatus) {
      pump.status = body.setStatus;
      await this.pumpRepo.save(pump);
    }
    return { pump, log: saved };
  }

  private async ensurePipelineSchema(): Promise<boolean> {
    if (this.pipelineSchemaChecked) return false;
    this.pipelineSchemaChecked = true;
    const connection = this.pipelineRepo.manager?.connection;
    if (!connection?.createQueryRunner) return false;
    const qr = connection.createQueryRunner();
    try {
      await qr.connect();
      await new RoadRoutedPipelinesAndLaterals1710000015000().up(qr);
      return true;
    } catch (err: any) {
      this.logger.warn(`Auto-repair of pipeline schema failed: ${err?.message ?? err}`);
      return false;
    } finally {
      await qr.release().catch(() => undefined);
    }
  }

  private async findPipelinesSafe(order?: any): Promise<DistributionPipeline[]> {
    try {
      return await this.pipelineRepo.find(order ? { order } : undefined);
    } catch (err: any) {
      const msg = String(err?.message ?? '').toLowerCase();
      if (msg.includes('does not exist') || msg.includes('no such column')) {
        const repaired = await this.ensurePipelineSchema();
        if (repaired) {
          return this.pipelineRepo.find(order ? { order } : undefined);
        }
      }
      throw err;
    }
  }

  // ── Pipelines ─────────────────────────────────────────────────────────────

  listPipelines() {
    return this.findPipelinesSafe({ code: 'ASC' });
  }

  async getPipeline(id: string) {
    const pipeline = await this.pipelineRepo.findOne({ where: { id } });
    if (!pipeline) throw new NotFoundException('Pipeline not found');
    const leaks = await this.leakRepo.find({
      where: { pipelineId: id },
      order: { reportedAt: 'DESC' },
      take: 20,
    });
    return { ...pipeline, recentLeaks: leaks };
  }

  async createPipeline(body: {
    name: string;
    code: string;
    pipelineTier?: PipelineTier;
    connectedMeterId?: string | null;
    connectedDeviceId?: string | null;
    roadAnchorPoint?: [number, number] | null;
    routedOnRoad?: boolean;
    snapToRoads?: boolean;
    operationalZone?: string | null;
    material?: string | null;
    diameterMm?: number | null;
    lengthMeters?: number | null;
    pathCoordinates: Array<[number, number]>;
    status?: PipelineStatus;
    notes?: string | null;
  }) {
    if (!body?.name?.trim()) throw new BadRequestException('name is required');
    if (!body?.code?.trim()) throw new BadRequestException('code is required');
    if (!Array.isArray(body.pathCoordinates) || body.pathCoordinates.length < 2) {
      throw new BadRequestException('pathCoordinates requires at least 2 [lat,lng] points');
    }
    for (const pt of body.pathCoordinates) {
      if (!Array.isArray(pt) || pt.length < 2 || typeof pt[0] !== 'number' || typeof pt[1] !== 'number') {
        throw new BadRequestException('pathCoordinates must be [lat,lng] number pairs');
      }
    }

    let pathCoordinates: LatLng[] = body.pathCoordinates;
    let routedOnRoad = Boolean(body.routedOnRoad);
    if (body.snapToRoads && this.roadRouting) {
      const snappedPts = await Promise.all(
        pathCoordinates.map((pt) => this.roadRouting!.snapToNearestRoad(pt)),
      );
      const segments: LatLng[] = [];
      for (let i = 1; i < snappedPts.length; i++) {
        const seg = await this.roadRouting.routeAlongRoad(
          snappedPts[i - 1].roadPoint,
          snappedPts[i].roadPoint,
        );
        if (seg.routedOnRoad) routedOnRoad = true;
        if (i === 1) segments.push(...seg.path);
        else segments.push(...seg.path.slice(1));
      }
      if (segments.length >= 2) pathCoordinates = segments;
    }

    const computedLength =
      body.lengthMeters != null ? Number(body.lengthMeters) : polylineLengthMeters(pathCoordinates);

    const entity = this.pipelineRepo.create({
      name: body.name.trim(),
      code: body.code.trim().toUpperCase(),
      pipelineTier: body.pipelineTier ?? 'main',
      connectedMeterId: body.connectedMeterId ?? null,
      connectedDeviceId: body.connectedDeviceId ?? null,
      roadAnchorPoint: body.roadAnchorPoint ?? null,
      routedOnRoad,
      operationalZone: body.operationalZone?.trim() || null,
      material: body.material ?? null,
      diameterMm: body.diameterMm ?? null,
      lengthMeters: computedLength,
      pathCoordinates,
      status: body.status ?? 'operational',
      notes: body.notes ?? null,
    });
    return this.pipelineRepo.save(entity);
  }

  async updatePipeline(id: string, body: Partial<DistributionPipeline>) {
    const pipeline = await this.pipelineRepo.findOne({ where: { id } });
    if (!pipeline) throw new NotFoundException('Pipeline not found');
    if (body.name != null) pipeline.name = String(body.name).trim();
    if (body.code != null) pipeline.code = String(body.code).trim().toUpperCase();
    if (body.pipelineTier != null) pipeline.pipelineTier = body.pipelineTier;
    if (body.connectedMeterId !== undefined) pipeline.connectedMeterId = body.connectedMeterId;
    if (body.connectedDeviceId !== undefined) pipeline.connectedDeviceId = body.connectedDeviceId;
    if (body.roadAnchorPoint !== undefined) pipeline.roadAnchorPoint = body.roadAnchorPoint;
    if (body.routedOnRoad !== undefined) pipeline.routedOnRoad = Boolean(body.routedOnRoad);
    if (body.operationalZone !== undefined) {
      pipeline.operationalZone = body.operationalZone?.trim() || null;
    }
    if (body.material !== undefined) pipeline.material = body.material;
    if (body.diameterMm !== undefined) pipeline.diameterMm = body.diameterMm;
    if (body.lengthMeters !== undefined) pipeline.lengthMeters = body.lengthMeters;
    if (body.pathCoordinates != null) {
      if (!Array.isArray(body.pathCoordinates) || body.pathCoordinates.length < 2) {
        throw new BadRequestException('pathCoordinates requires at least 2 points');
      }
      pipeline.pathCoordinates = body.pathCoordinates;
      if (body.lengthMeters === undefined) {
        pipeline.lengthMeters = polylineLengthMeters(body.pathCoordinates);
      }
    }
    if (body.status != null) pipeline.status = body.status;
    if (body.notes !== undefined) pipeline.notes = body.notes;
    return this.pipelineRepo.save(pipeline);
  }

  async syncRoutedNetwork(
    segments: RoutedPipelineSegment[],
    replaceAll = false,
    actor = 'Admin',
  ) {
    if (!Array.isArray(segments)) {
      throw new BadRequestException('segments array is required');
    }
    for (const seg of segments) {
      if (!seg?.code?.trim() || !seg?.name?.trim()) {
        throw new BadRequestException('Each pipeline segment requires code and name');
      }
      if (!Array.isArray(seg.pathCoordinates) || seg.pathCoordinates.length < 2) {
        throw new BadRequestException(`Segment ${seg.code} requires at least 2 pathCoordinates`);
      }
    }

    const existing = await this.findPipelinesSafe();
    const toRemove = existing.filter((p) => {
      if (replaceAll) return true;
      return (
        p.code.startsWith('AUTO-MAIN-') ||
        p.code.startsWith('LAT-') ||
        p.pipelineTier === 'service_lateral'
      );
    });
    if (toRemove.length > 0) {
      await Promise.all(toRemove.map((r) => this.pipelineRepo.delete(r.id)));
    }

    const savedRows: DistributionPipeline[] = [];
    for (const seg of segments) {
      const code = seg.code.trim().toUpperCase();
      const dup = await this.pipelineRepo.findOne({ where: { code } });
      const row = dup
        ? Object.assign(dup, {
            name: seg.name.trim(),
            pipelineTier: seg.pipelineTier ?? 'main',
            operationalZone: seg.operationalZone ?? null,
            material: seg.material ?? 'HDPE',
            diameterMm: seg.diameterMm ?? (seg.pipelineTier === 'service_lateral' ? 25 : 160),
            lengthMeters: seg.lengthMeters ?? polylineLengthMeters(seg.pathCoordinates),
            pathCoordinates: seg.pathCoordinates,
            connectedMeterId: seg.connectedMeterId ?? null,
            connectedDeviceId: seg.connectedDeviceId ?? null,
            roadAnchorPoint: seg.roadAnchorPoint ?? null,
            routedOnRoad: Boolean(seg.routedOnRoad),
            notes: seg.notes ?? null,
          })
        : this.pipelineRepo.create({
            code,
            name: seg.name.trim(),
            pipelineTier: seg.pipelineTier ?? 'main',
            operationalZone: seg.operationalZone ?? null,
            material: seg.material ?? 'HDPE',
            diameterMm: seg.diameterMm ?? (seg.pipelineTier === 'service_lateral' ? 25 : 160),
            lengthMeters: seg.lengthMeters ?? polylineLengthMeters(seg.pathCoordinates),
            pathCoordinates: seg.pathCoordinates,
            connectedMeterId: seg.connectedMeterId ?? null,
            connectedDeviceId: seg.connectedDeviceId ?? null,
            roadAnchorPoint: seg.roadAnchorPoint ?? null,
            routedOnRoad: Boolean(seg.routedOnRoad),
            status: 'operational',
            notes: seg.notes ?? null,
          });
      savedRows.push(await this.pipelineRepo.save(row));
    }

    const mainCount = savedRows.filter((p) => p.pipelineTier !== 'service_lateral').length;
    const lateralCount = savedRows.filter((p) => p.pipelineTier === 'service_lateral').length;

    await this.audit?.record({
      actor,
      action: 'PIPELINES_ROAD_ROUTED',
      category: 'DISTRIBUTION',
      targetEntity: 'distribution_pipelines',
      details: `Synchronized road-routed pipe network (${mainCount} mains, ${lateralCount} service laterals, replaceAll=${replaceAll})`,
      status: 'SUCCESS',
    });

    return {
      synced: true,
      mainCount,
      lateralCount,
      pipelines: savedRows,
    };
  }

  async autoRouteNetwork(
    options: {
      zone?: string;
      replaceAll?: boolean;
      osrmBaseUrl?: string;
    } = {},
    actor = 'Admin',
  ) {
    if (!this.deviceRepo || !this.roadRouting) {
      throw new BadRequestException('Device repository or road router is unavailable');
    }
    const zoneFilter = options.zone?.trim().toLowerCase();
    const [devices, reservoirs] = await Promise.all([
      this.deviceRepo.find({ order: { meterId: 'ASC' } }),
      this.reservoirRepo.find({ order: { name: 'ASC' } }),
    ]);

    const plottedDevices = devices.filter(
      (d) =>
        d.latitude != null &&
        d.longitude != null &&
        (!zoneFilter || (d.zone ?? '').toLowerCase() === zoneFilter),
    );
    const plottedReservoirs = reservoirs.filter(
      (r) =>
        r.latitude != null &&
        r.longitude != null &&
        (!zoneFilter || (r.operationalZone ?? '').toLowerCase() === zoneFilter),
    );

    const nodes: PlottedNodeInput[] = [
      ...plottedReservoirs.map((r) => ({
        kind: 'reservoir' as const,
        id: r.id,
        label: r.name,
        zone: r.operationalZone,
        latitude: r.latitude as number,
        longitude: r.longitude as number,
      })),
      ...plottedDevices.map((d) => ({
        kind: 'device' as const,
        id: d.id,
        label: d.meterId,
        zone: d.zone,
        latitude: d.latitude as number,
        longitude: d.longitude as number,
      })),
    ];

    if (nodes.length === 0) {
      return {
        synced: false,
        needsBrowserOsrm: false,
        message: 'No plotted devices or reservoirs with GPS coordinates found.',
        nodes: [],
      };
    }

    const built = await this.roadRouting.buildRoadAlignedNetwork({
      nodes,
      osrmBaseUrl: options.osrmBaseUrl,
      requireRealRoads: true,
    });

    if (!built.osrmReachable) {
      return {
        synced: false,
        needsBrowserOsrm: true,
        message: 'Server could not reach OSRM; browser client can compute road geometry and upload via /pipelines/sync-network.',
        nodes,
      };
    }

    const res = await this.syncRoutedNetwork(built.segments, Boolean(options.replaceAll), actor);
    return {
      ...res,
      needsBrowserOsrm: false,
      routedOnRoadCount: built.routedOnRoadCount,
    };
  }

  // ── Leak Reports ──────────────────────────────────────────────────────────

  listLeaks(status?: LeakStatus) {
    if (status) {
      return this.leakRepo.find({ where: { status }, order: { reportedAt: 'DESC' } });
    }
    return this.leakRepo.find({ order: { reportedAt: 'DESC' } });
  }

  async getLeak(id: string) {
    const leak = await this.leakRepo.findOne({ where: { id } });
    if (!leak) throw new NotFoundException('Leak report not found');
    return leak;
  }

  async createLeak(
    body: {
      pipelineId?: string | null;
      deviceId?: string | null;
      ticketId?: string | null;
      operationalZone?: string | null;
      latitude: number;
      longitude: number;
      severity?: LeakSeverity;
      estimatedLossLitersPerHour?: number | null;
      description?: string | null;
      reportedAt?: string | Date;
      status?: LeakStatus;
    },
    reportedById?: string | null,
  ) {
    if (body.latitude == null || body.longitude == null) {
      throw new BadRequestException('latitude and longitude are required');
    }
    if (body.pipelineId) {
      const pipe = await this.pipelineRepo.findOne({ where: { id: body.pipelineId } });
      if (!pipe) throw new NotFoundException('Pipeline not found');
      if (pipe.status === 'operational') {
        pipe.status = 'leaking';
        await this.pipelineRepo.save(pipe);
      }
    }
    const leak = this.leakRepo.create({
      pipelineId: body.pipelineId ?? null,
      deviceId: body.deviceId ?? null,
      ticketId: body.ticketId ?? null,
      operationalZone: body.operationalZone?.trim() || null,
      latitude: Number(body.latitude),
      longitude: Number(body.longitude),
      severity: body.severity ?? 'medium',
      estimatedLossLitersPerHour:
        body.estimatedLossLitersPerHour != null ? Number(body.estimatedLossLitersPerHour) : null,
      status: body.status ?? 'reported',
      description: body.description ?? null,
      reportedAt: body.reportedAt ? asDate(body.reportedAt, 'reportedAt') : new Date(),
      repairedAt: null,
      reportedById: reportedById ?? null,
    });
    const saved = await this.leakRepo.save(leak);
    if (saved.status === 'reported' || saved.status === 'verified') {
      await this.alertsService?.syncOpenLeakAlerts().catch(() => null);
      await this.notifications
        ?.notifyAdmins({
          type: 'possible_leak',
          title: `Distribution Leak Reported (${saved.operationalZone || 'Network'})`,
          message:
            saved.description?.trim() ||
            `Severity ${saved.severity} leak reported at (${saved.latitude.toFixed(4)}, ${saved.longitude.toFixed(4)})`,
          relatedId: saved.id,
        })
        .catch(() => null);
    }
    return saved;
  }

  async updateLeak(id: string, body: Partial<LeakReport>) {
    const leak = await this.leakRepo.findOne({ where: { id } });
    if (!leak) throw new NotFoundException('Leak report not found');
    if (body.pipelineId !== undefined) leak.pipelineId = body.pipelineId;
    if (body.deviceId !== undefined) leak.deviceId = body.deviceId;
    if (body.ticketId !== undefined) leak.ticketId = body.ticketId;
    if (body.operationalZone !== undefined) {
      leak.operationalZone = body.operationalZone?.trim() || null;
    }
    if (body.latitude != null) leak.latitude = Number(body.latitude);
    if (body.longitude != null) leak.longitude = Number(body.longitude);
    if (body.severity != null) leak.severity = body.severity;
    if (body.estimatedLossLitersPerHour !== undefined) {
      leak.estimatedLossLitersPerHour =
        body.estimatedLossLitersPerHour != null ? Number(body.estimatedLossLitersPerHour) : null;
    }
    if (body.description !== undefined) leak.description = body.description;
    if (body.status != null) {
      leak.status = body.status;
      if (body.status === 'repaired' && !leak.repairedAt) {
        leak.repairedAt = new Date();
      }
    }
    if (body.repairedAt !== undefined) {
      leak.repairedAt = body.repairedAt ? asDate(body.repairedAt, 'repairedAt') : null;
    }
    const saved = await this.leakRepo.save(leak);
    await this.alertsService?.syncOpenLeakAlerts().catch(() => null);
    return saved;
  }

  /** Compact layers for GIS overview. */
  async getGisLayers(zoneFilter?: string) {
    const zone = zoneFilter?.trim().toLowerCase();
    const matchZone = (z: string | null | undefined) =>
      !zone || (z ?? '').toLowerCase() === zone;

    const [sources, reservoirs, pumps, pipelines, leaks] = await Promise.all([
      this.sourceRepo.find().catch((): WaterSource[] => []),
      this.reservoirRepo.find().catch((): Reservoir[] => []),
      this.pumpRepo.find().catch((): Pump[] => []),
      this.findPipelinesSafe().catch((): DistributionPipeline[] => []),
      this.leakRepo
        .find({
          where: { status: In(['reported', 'verified'] as LeakStatus[]) },
          order: { reportedAt: 'DESC' },
        })
        .catch((): LeakReport[] => []),
    ]);

    return {
      sources: sources
        .filter((s) => s.latitude != null && s.longitude != null && matchZone(s.operationalZone))
        .map((s) => ({
          id: s.id,
          name: s.name,
          sourceType: s.sourceType,
          status: s.status,
          operationalZone: s.operationalZone,
          latitude: s.latitude as number,
          longitude: s.longitude as number,
          designCapacityLitersPerDay: s.designCapacityLitersPerDay,
        })),
      reservoirs: reservoirs
        .filter((r) => r.latitude != null && r.longitude != null && matchZone(r.operationalZone))
        .map((r) => {
          const pct =
            r.maxCapacityLiters > 0 ? (r.currentLevelLiters / r.maxCapacityLiters) * 100 : 0;
          return {
            id: r.id,
            name: r.name,
            status: r.status,
            operationalZone: r.operationalZone,
            latitude: r.latitude as number,
            longitude: r.longitude as number,
            maxCapacityLiters: r.maxCapacityLiters,
            currentLevelLiters: r.currentLevelLiters,
            percentFull: Math.round(pct * 10) / 10,
          };
        }),
      pumps: pumps
        .filter((p) => p.latitude != null && p.longitude != null && matchZone(p.operationalZone))
        .map((p) => ({
          id: p.id,
          name: p.name,
          pumpType: p.pumpType,
          status: p.status,
          operationalZone: p.operationalZone,
          latitude: p.latitude as number,
          longitude: p.longitude as number,
          ratedFlowLpm: p.ratedFlowLpm,
        })),
      pipelines: pipelines
        .filter((p) => matchZone(p.operationalZone) && Array.isArray(p.pathCoordinates) && p.pathCoordinates.length >= 2)
        .map((p) => ({
          id: p.id,
          name: p.name,
          code: p.code,
          pipelineTier: p.pipelineTier ?? 'main',
          connectedMeterId: p.connectedMeterId ?? null,
          connectedDeviceId: p.connectedDeviceId ?? null,
          roadAnchorPoint: p.roadAnchorPoint ?? null,
          routedOnRoad: Boolean(p.routedOnRoad),
          status: p.status,
          operationalZone: p.operationalZone,
          material: p.material,
          diameterMm: p.diameterMm,
          lengthMeters: p.lengthMeters,
          pathCoordinates: p.pathCoordinates,
        })),
      leaks: leaks
        .filter((l) => matchZone(l.operationalZone))
        .map((l) => ({
          id: l.id,
          pipelineId: l.pipelineId,
          status: l.status,
          severity: l.severity,
          operationalZone: l.operationalZone,
          latitude: l.latitude,
          longitude: l.longitude,
          estimatedLossLitersPerHour: l.estimatedLossLitersPerHour,
          description: l.description,
          reportedAt: l.reportedAt,
        })),
    };
  }
}
