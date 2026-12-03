import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NrwReport, NrwPeriodType } from './nrw-report.entity';
import {
  calculateWaterBalance,
  hoursBetween,
  periodBounds,
} from './nrw-formula';
import { WaterSource } from '../distribution/water-source.entity';
import { WaterSourceLog } from '../distribution/water-source-log.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { Bill } from '../billing/bill.entity';
import { Customer } from '../customers/customer.entity';

export interface NrwCalculateDto {
  periodType: NrwPeriodType;
  periodKey: string;
  operationalZone?: string | null;
  /** Optional override; otherwise sum overlapping source volume logs. */
  systemInputLiters?: number;
  /** Optional override; otherwise sum bill.usageLiters for matching period/zone. */
  billedAuthorizedLiters?: number;
  /** Firefighting / free public taps etc. Default 0. */
  unbilledAuthorizedLiters?: number;
  /** Optional override of leak-derived physical loss estimate. */
  physicalLossesEstimateLiters?: number;
  notes?: string | null;
  /** When true, also persist one report per distinct operational zone. */
  includeZoneBreakdown?: boolean;
}

@Injectable()
export class NrwService {
  constructor(
    @InjectRepository(NrwReport) private readonly reportRepo: Repository<NrwReport>,
    @InjectRepository(WaterSource) private readonly sourceRepo: Repository<WaterSource>,
    @InjectRepository(WaterSourceLog) private readonly sourceLogRepo: Repository<WaterSourceLog>,
    @InjectRepository(LeakReport) private readonly leakRepo: Repository<LeakReport>,
    @InjectRepository(Bill) private readonly billRepo: Repository<Bill>,
    @InjectRepository(Customer) private readonly customerRepo: Repository<Customer>,
  ) {}

  listReports(params?: {
    periodType?: NrwPeriodType;
    periodKey?: string;
    operationalZone?: string | null;
  }) {
    const where: any = {};
    if (params?.periodType) where.periodType = params.periodType;
    if (params?.periodKey) where.periodKey = params.periodKey;
    if (params?.operationalZone !== undefined) {
      where.operationalZone = params.operationalZone?.trim() || null;
    }
    return this.reportRepo.find({
      where: Object.keys(where).length ? where : undefined,
      order: { periodKey: 'DESC', operationalZone: 'ASC' },
    });
  }

  async getTrends(periodType: NrwPeriodType = 'monthly', limit = 12) {
    const rows = await this.reportRepo.find({
      where: { periodType, operationalZone: null as any },
      order: { periodKey: 'ASC' },
    });
    // Some drivers don't match null well — filter in memory
    const utilityWide = rows
      .filter((r) => !r.operationalZone)
      .slice(-Math.max(1, Math.min(limit, 60)));
    return {
      periodType,
      formula: {
        nrwVolume: 'systemInputLiters - billedAuthorizedLiters',
        nrwPercent: '(nrwLiters / systemInputLiters) * 100',
      },
      points: utilityWide.map((r) => ({
        periodKey: r.periodKey,
        systemInputLiters: r.systemInputLiters,
        billedAuthorizedLiters: r.billedAuthorizedLiters,
        unbilledAuthorizedLiters: r.unbilledAuthorizedLiters,
        apparentLossesLiters: r.apparentLossesLiters,
        physicalLossesLiters: r.physicalLossesLiters,
        nrwLiters: r.nrwLiters,
        nrwPercentage: r.nrwPercentage,
        calculatedAt: r.calculatedAt,
      })),
    };
  }

  async getHotspots(periodKey?: string) {
    let reports = await this.reportRepo.find({ order: { nrwPercentage: 'DESC' } });
    reports = reports.filter((r) => Boolean(r.operationalZone));
    if (periodKey) {
      reports = reports.filter((r) => r.periodKey === periodKey);
    } else if (reports.length) {
      const latest = [...reports].sort((a, b) => b.periodKey.localeCompare(a.periodKey))[0]
        .periodKey;
      reports = reports.filter((r) => r.periodKey === latest);
    }
    reports.sort((a, b) => b.nrwPercentage - a.nrwPercentage);
    return {
      periodKey: reports[0]?.periodKey ?? periodKey ?? null,
      hotspots: reports.map((r) => ({
        operationalZone: r.operationalZone,
        nrwPercentage: r.nrwPercentage,
        nrwLiters: r.nrwLiters,
        systemInputLiters: r.systemInputLiters,
        physicalLossesLiters: r.physicalLossesLiters,
        apparentLossesLiters: r.apparentLossesLiters,
      })),
    };
  }

  async calculate(dto: NrwCalculateDto, calculatedById?: string | null) {
    if (!dto?.periodType || !['monthly', 'yearly'].includes(dto.periodType)) {
      throw new BadRequestException('periodType must be monthly or yearly');
    }
    if (!dto.periodKey?.trim()) throw new BadRequestException('periodKey is required');

    let bounds: { start: Date; end: Date };
    try {
      bounds = periodBounds(dto.periodType, dto.periodKey.trim());
    } catch (e: any) {
      throw new BadRequestException(e?.message ?? 'Invalid periodKey');
    }

    const zone = dto.operationalZone?.trim() || null;
    const report = await this.buildAndSaveReport(
      {
        ...dto,
        periodKey: dto.periodKey.trim(),
        operationalZone: zone,
        unbilledAuthorizedLiters: dto.unbilledAuthorizedLiters ?? 0,
      },
      bounds,
      calculatedById,
    );

    const zoneReports: NrwReport[] = [];
    if (dto.includeZoneBreakdown && !zone) {
      const zones = await this.discoverZones();
      for (const z of zones) {
        zoneReports.push(
          await this.buildAndSaveReport(
            {
              ...dto,
              periodKey: dto.periodKey.trim(),
              operationalZone: z,
              unbilledAuthorizedLiters: dto.unbilledAuthorizedLiters ?? 0,
              // Do not reuse utility-wide overrides for zone slices unless explicitly set
              systemInputLiters: undefined,
              billedAuthorizedLiters: undefined,
              physicalLossesEstimateLiters: undefined,
            },
            bounds,
            calculatedById,
          ),
        );
      }
    }

    return {
      report,
      zoneReports,
      formula: calculateWaterBalance({
        systemInputLiters: report.systemInputLiters,
        billedAuthorizedLiters: report.billedAuthorizedLiters,
        unbilledAuthorizedLiters: report.unbilledAuthorizedLiters,
        physicalLossesEstimateLiters: report.physicalLossesLiters,
      }),
    };
  }

  private async discoverZones(): Promise<string[]> {
    const [sources, customers, leaks] = await Promise.all([
      this.sourceRepo.find(),
      this.customerRepo.find(),
      this.leakRepo.find(),
    ]);
    const set = new Set<string>();
    for (const s of sources) if (s.operationalZone?.trim()) set.add(s.operationalZone.trim());
    for (const c of customers) if (c.zone?.trim()) set.add(c.zone.trim());
    for (const l of leaks) if (l.operationalZone?.trim()) set.add(l.operationalZone.trim());
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }

  private async buildAndSaveReport(
    dto: NrwCalculateDto,
    bounds: { start: Date; end: Date },
    calculatedById?: string | null,
  ): Promise<NrwReport> {
    const zone = dto.operationalZone?.trim() || null;

    const systemInputLiters =
      dto.systemInputLiters != null
        ? Number(dto.systemInputLiters)
        : await this.sumSystemInput(bounds, zone);

    const billedAuthorizedLiters =
      dto.billedAuthorizedLiters != null
        ? Number(dto.billedAuthorizedLiters)
        : await this.sumBilledAuthorized(dto.periodType, dto.periodKey!, zone);

    const unbilledAuthorizedLiters = Number(dto.unbilledAuthorizedLiters ?? 0);

    const physicalEstimate =
      dto.physicalLossesEstimateLiters != null
        ? Number(dto.physicalLossesEstimateLiters)
        : await this.estimatePhysicalLosses(bounds, zone);

    const balance = calculateWaterBalance({
      systemInputLiters,
      billedAuthorizedLiters,
      unbilledAuthorizedLiters,
      physicalLossesEstimateLiters: physicalEstimate,
    });

    const existing = await this.findExisting(dto.periodType, dto.periodKey!, zone);
    const payload: Partial<NrwReport> = {
      periodType: dto.periodType,
      periodKey: dto.periodKey!,
      operationalZone: zone,
      systemInputLiters: balance.systemInputLiters,
      billedAuthorizedLiters: balance.billedAuthorizedLiters,
      unbilledAuthorizedLiters: balance.unbilledAuthorizedLiters,
      apparentLossesLiters: balance.apparentLossesLiters,
      physicalLossesLiters: balance.physicalLossesLiters,
      nrwLiters: balance.nrwLiters,
      nrwPercentage: balance.nrwPercentage,
      calculatedAt: new Date(),
      notes: dto.notes ?? existing?.notes ?? null,
      calculatedById: calculatedById ?? null,
    };

    if (existing) {
      Object.assign(existing, payload);
      return this.reportRepo.save(existing);
    }
    return this.reportRepo.save(this.reportRepo.create(payload));
  }

  private async findExisting(
    periodType: NrwPeriodType,
    periodKey: string,
    zone: string | null,
  ) {
    const all = await this.reportRepo.find({ where: { periodType, periodKey } });
    return all.find((r) => (r.operationalZone ?? null) === zone) ?? null;
  }

  private async sumSystemInput(
    bounds: { start: Date; end: Date },
    zone: string | null,
  ): Promise<number> {
    const sources = await this.sourceRepo.find();
    const sourceIds = new Set(
      sources
        .filter((s) => !zone || (s.operationalZone ?? '').toLowerCase() === zone.toLowerCase())
        .map((s) => s.id),
    );
    const logs = await this.sourceLogRepo.find();
    let total = 0;
    for (const log of logs) {
      if (!sourceIds.has(log.sourceId)) continue;
      const start = new Date(log.periodStart);
      const end = new Date(log.periodEnd);
      // Include logs that overlap the reporting window
      if (end <= bounds.start || start >= bounds.end) continue;
      total += Number(log.volumeSuppliedLiters) || 0;
    }
    return total;
  }

  private async sumBilledAuthorized(
    periodType: NrwPeriodType,
    periodKey: string,
    zone: string | null,
  ): Promise<number> {
    const bills = await this.billRepo.find();
    const customers = zone ? await this.customerRepo.find() : [];
    const customerIds = zone
      ? new Set(
          customers
            .filter((c) => (c.zone ?? '').toLowerCase() === zone.toLowerCase())
            .map((c) => c.id),
        )
      : null;

    let total = 0;
    for (const bill of bills) {
      if (bill.status === 'cancelled') continue;
      if (customerIds && !customerIds.has(bill.customerId)) continue;
      const bp = (bill.billingPeriod ?? '').trim();
      if (periodType === 'monthly') {
        if (!bp.startsWith(periodKey)) continue;
      } else {
        if (!bp.startsWith(`${periodKey}-`) && bp !== periodKey) continue;
      }
      total += Number((bill as any).usageLiters) || 0;
    }
    return total;
  }

  private async estimatePhysicalLosses(
    bounds: { start: Date; end: Date },
    zone: string | null,
  ): Promise<number> {
    const leaks = await this.leakRepo.find();
    const hours = hoursBetween(bounds.start, bounds.end);
    let total = 0;
    for (const leak of leaks) {
      if (zone && (leak.operationalZone ?? '').toLowerCase() !== zone.toLowerCase()) continue;
      if (leak.status === 'repaired' && leak.repairedAt && new Date(leak.repairedAt) < bounds.start) {
        continue;
      }
      const reportedAt = new Date(leak.reportedAt);
      if (reportedAt >= bounds.end) continue;
      const lossEnd =
        leak.status === 'repaired' && leak.repairedAt
          ? new Date(Math.min(new Date(leak.repairedAt).getTime(), bounds.end.getTime()))
          : bounds.end;
      const lossStart = new Date(Math.max(reportedAt.getTime(), bounds.start.getTime()));
      if (lossEnd <= lossStart) continue;
      const activeHours = hoursBetween(lossStart, lossEnd);
      const rate = Number(leak.estimatedLossLitersPerHour) || 0;
      total += rate * activeHours;
    }
    // Cap absurd estimates to period window scale when rate missing — still return total
    void hours;
    return total;
  }
}
