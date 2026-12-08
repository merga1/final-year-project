import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Device, Connectivity } from '../devices/device.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { Customer } from '../customers/customer.entity';
import { Alert } from '../alerts/alert.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Technician } from '../technicians/technician.entity';
import { DistributionService } from '../distribution/distribution.service';

export interface GisOverviewQuery {
  zone?: string;
  connectivity?: Connectivity;
  onlyAlerts?: boolean;
  bbox?: {
    minLat: number;
    minLng: number;
    maxLat: number;
    maxLng: number;
  };
}

const DEFAULT_CENTER = { latitude: 9.0192, longitude: 38.7525 };

function inBbox(
  lat: number | null | undefined,
  lng: number | null | undefined,
  bbox?: GisOverviewQuery['bbox'],
): boolean {
  if (lat == null || lng == null) return false;
  if (!bbox) return true;
  return lat >= bbox.minLat && lat <= bbox.maxLat && lng >= bbox.minLng && lng <= bbox.maxLng;
}

@Injectable()
export class GisService {
  private readonly logger = new Logger(GisService.name);

  constructor(
    @InjectRepository(Device) private readonly deviceRepo: Repository<Device>,
    @InjectRepository(DeviceReading) private readonly readingRepo: Repository<DeviceReading>,
    @InjectRepository(Customer) private readonly customerRepo: Repository<Customer>,
    @InjectRepository(Alert) private readonly alertRepo: Repository<Alert>,
    @InjectRepository(SupportTicket) private readonly ticketRepo: Repository<SupportTicket>,
    @InjectRepository(Technician) private readonly technicianRepo: Repository<Technician>,
    @Optional() private readonly distributionService?: DistributionService,
  ) {}

  async getOverview(query: GisOverviewQuery = {}) {
    const [devices, customers, openAlerts, tickets, technicians] = await Promise.all([
      this.deviceRepo.find({ order: { meterId: 'ASC' } }),
      this.customerRepo.find(),
      this.alertRepo.find({ where: { acknowledged: false }, order: { createdAt: 'DESC' } }),
      this.ticketRepo.find({ order: { createdAt: 'DESC' } }),
      this.technicianRepo.find(),
    ]);

    const customerById = new Map(customers.map((c) => [c.id, c]));
    const techById = new Map(technicians.map((t) => [t.id, t]));

    // Fetch latest reading per plotted device in small batches to avoid exhausting DB pool limits.
    const plottedAll = devices.filter(
      (d) => d.latitude != null && d.longitude != null,
    );
    const latestByMeter = new Map<string, DeviceReading>();
    for (let i = 0; i < plottedAll.length; i += 10) {
      const batch = plottedAll.slice(i, i + 10);
      await Promise.all(
        batch.map(async (dev) => {
          const latest = await this.readingRepo.findOne({
            where: { meterId: dev.meterId },
            order: { timestamp: 'DESC' },
          });
          if (latest) latestByMeter.set(dev.meterId, latest);
        }),
      );
    }

    const openAlertsByMeter = new Map<string, Alert[]>();
    for (const a of openAlerts) {
      const list = openAlertsByMeter.get(a.meterId) ?? [];
      list.push(a);
      openAlertsByMeter.set(a.meterId, list);
    }

    const activeTicketByMeterOrCustomer = new Map<string, SupportTicket>();
    const activeStatuses = new Set(['pending', 'open', 'assigned', 'accepted', 'in_progress', 'awaiting_customer']);
    for (const t of tickets) {
      if (!activeStatuses.has((t.status ?? '').toLowerCase())) continue;
      if (t.deviceId && !activeTicketByMeterOrCustomer.has(t.deviceId)) {
        activeTicketByMeterOrCustomer.set(t.deviceId, t);
      }
      if (t.customerId && !activeTicketByMeterOrCustomer.has(t.customerId)) {
        activeTicketByMeterOrCustomer.set(t.customerId, t);
      }
    }

    const zones = Array.from(
      new Set(devices.map((d) => d.zone).filter((z): z is string => Boolean(z?.trim()))),
    ).sort((a, b) => a.localeCompare(b));

    const zoneFilter = query.zone?.trim().toLowerCase();

    const filteredDevices = plottedAll.filter((d) => {
      if (!inBbox(d.latitude, d.longitude, query.bbox)) return false;
      if (zoneFilter && (d.zone ?? '').toLowerCase() !== zoneFilter) return false;
      if (query.connectivity && d.connectivity !== query.connectivity) return false;
      if (query.onlyAlerts && !(openAlertsByMeter.get(d.meterId)?.length)) return false;
      return true;
    });

    const plottedMeterSet = new Set(filteredDevices.map((d) => d.meterId));

    const mappedDevices = filteredDevices.map((d) => {
      const cust = d.customerId ? customerById.get(d.customerId) : undefined;
      const latest = latestByMeter.get(d.meterId);
      const devAlerts = openAlertsByMeter.get(d.meterId) ?? [];
      const activeTicket =
        activeTicketByMeterOrCustomer.get(d.meterId) ??
        (d.customerId ? activeTicketByMeterOrCustomer.get(d.customerId) : undefined);

      return {
        id: d.id,
        meterId: d.meterId,
        zone: d.zone,
        customerId: d.customerId ?? null,
        customerName: cust?.name ?? null,
        customerAddress: cust?.address ?? null,
        connectivity: d.connectivity,
        valveState: d.valveState,
        batteryPercent: d.batteryPercent,
        isSimulated: Boolean(d.isSimulated),
        latitude: d.latitude as number,
        longitude: d.longitude as number,
        lastSeenAt: d.lastSeenAt,
        openAlertsCount: devAlerts.length,
        activeTicketId: activeTicket?.id ?? null,
        latestReading: latest
          ? {
              flowRateLpm: latest.flowRateLpm,
              totalUsageLiters: latest.totalUsageLiters,
              turbidityNtu: latest.turbidityNtu,
              timestamp: latest.timestamp,
            }
          : null,
      };
    });

    const devByMeter = new Map(devices.map((d) => [d.meterId, d]));
    const devById = new Map(devices.map((d) => [d.id, d]));

    const mappedAlerts = openAlerts
      .map((a) => {
        const dev = devByMeter.get(a.meterId) ?? devById.get(a.deviceId);
        if (!dev || !inBbox(dev.latitude, dev.longitude, query.bbox)) return null;
        if (zoneFilter && (dev.zone ?? '').toLowerCase() !== zoneFilter) return null;
        if (query.connectivity && dev.connectivity !== query.connectivity) return null;
        const cust = dev.customerId ? customerById.get(dev.customerId) : undefined;
        return {
          id: a.id,
          type: a.type,
          severity: a.severity,
          message: a.message,
          meterId: a.meterId,
          deviceId: a.deviceId,
          zone: dev.zone ?? null,
          customerId: dev.customerId ?? null,
          customerName: cust?.name ?? null,
          latitude: dev.latitude as number,
          longitude: dev.longitude as number,
          createdAt: a.createdAt,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    // Active technicians currently assigned to open tickets linked to plotted meters
    const activeFieldStatuses = new Set(['assigned', 'accepted', 'in_progress']);
    const seenTechIds = new Set<string>();
    const mappedTechnicians = tickets
      .filter((t) => t.technicianId && activeFieldStatuses.has((t.status ?? '').toLowerCase()))
      .map((t) => {
        if (!t.technicianId || seenTechIds.has(t.technicianId)) return null;
        const dev =
          (t.deviceId ? devByMeter.get(t.deviceId) ?? devById.get(t.deviceId) : undefined) ??
          devices.find((d) => t.customerId && d.customerId === t.customerId);
        if (!dev || !inBbox(dev.latitude, dev.longitude, query.bbox)) return null;
        if (zoneFilter && (dev.zone ?? '').toLowerCase() !== zoneFilter) return null;
        if (query.onlyAlerts && !plottedMeterSet.has(dev.meterId)) return null;

        const tech = techById.get(t.technicianId);
        seenTechIds.add(t.technicianId);
        return {
          id: t.technicianId,
          name: tech?.name ?? t.technicianName ?? 'Technician',
          phone: tech?.phone ?? null,
          status: tech?.status ?? 'on_duty',
          zone: dev.zone ?? tech?.zone ?? null,
          activeTicketId: t.id,
          ticketStatus: t.status,
          ticketType: t.type,
          targetMeterId: dev.meterId,
          latitude: dev.latitude as number,
          longitude: dev.longitude as number,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const center = mappedDevices.length
      ? {
          latitude:
            mappedDevices.reduce((sum, d) => sum + d.latitude, 0) / mappedDevices.length,
          longitude:
            mappedDevices.reduce((sum, d) => sum + d.longitude, 0) / mappedDevices.length,
        }
      : DEFAULT_CENTER;

    const unplottedDevices = devices
      .filter((d) => d.latitude == null || d.longitude == null)
      .map((d) => ({
        id: d.id,
        meterId: d.meterId,
        zone: d.zone,
        customerId: d.customerId ?? null,
        customerName: d.customerId ? customerById.get(d.customerId)?.name ?? null : null,
        connectivity: d.connectivity,
      }));

    let distributionLayers = {
      sources: [] as any[],
      reservoirs: [] as any[],
      pumps: [] as any[],
      pipelines: [] as any[],
      leaks: [] as any[],
    };
    if (this.distributionService) {
      try {
        distributionLayers = await this.distributionService.getGisLayers(query.zone);
      } catch (err: any) {
        this.logger.warn(
          `Failed to load distribution GIS layers cleanly: ${err?.message ?? err}`,
        );
      }
    }

    // Apply bbox filter to point-based distribution assets when provided
    const filterBbox = <T extends { latitude: number; longitude: number }>(items: T[]) =>
      items.filter((i) => inBbox(i.latitude, i.longitude, query.bbox));

    const filterPipelineBbox = (pipes: Array<{ pathCoordinates: Array<[number, number]> }>) => {
      if (!query.bbox) return pipes;
      return pipes.filter((p) =>
        p.pathCoordinates.some(([lat, lng]) => inBbox(lat, lng, query.bbox)),
      );
    };

    return {
      center,
      zones,
      stats: {
        totalDevices: devices.length,
        plottedDevices: mappedDevices.length,
        unplottedDevices: unplottedDevices.length,
        onlineCount: mappedDevices.filter((d) => d.connectivity === 'ONLINE').length,
        warningCount: mappedDevices.filter((d) => d.connectivity === 'WARNING').length,
        offlineCount: mappedDevices.filter((d) => d.connectivity === 'OFFLINE').length,
        unacknowledgedAlerts: mappedAlerts.length,
        activeTechnicians: mappedTechnicians.length,
        reservoirs: distributionLayers.reservoirs.length,
        pumps: distributionLayers.pumps.length,
        openLeaks: distributionLayers.leaks.length,
      },
      devices: mappedDevices,
      unplotted: unplottedDevices,
      alerts: mappedAlerts,
      technicians: mappedTechnicians,
      sources: filterBbox(distributionLayers.sources),
      reservoirs: filterBbox(distributionLayers.reservoirs),
      pumps: filterBbox(distributionLayers.pumps),
      pipelines: filterPipelineBbox(distributionLayers.pipelines),
      leaks: filterBbox(distributionLayers.leaks),
    };
  }
}
