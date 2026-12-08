import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { FindOptionsWhere, MoreThan, Repository } from 'typeorm';
import { Alert, AlertType, AlertSeverity } from './alert.entity';
import { Device } from '../devices/device.entity';
import { Customer } from '../customers/customer.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { DistributionPipeline } from '../distribution/distribution-pipeline.entity';
import { TechniciansService } from '../technicians/technicians.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AuditService } from '../audit/audit.service';

export interface EnrichedAlert extends Alert {
  customerId: string | null;
  customerName?: string | null;
  zone?: string | null;
}

@Injectable()
export class AlertsService {
  constructor(
    @InjectRepository(Alert)
    private readonly repo: Repository<Alert>,
    @Optional() private readonly audit?: AuditService,
    @Optional() @InjectRepository(Device) private readonly deviceRepo?: Repository<Device>,
    @Optional() @InjectRepository(Customer) private readonly customerRepo?: Repository<Customer>,
    @Optional() @InjectRepository(SupportTicket) private readonly ticketRepo?: Repository<SupportTicket>,
    @Optional() private readonly technicians?: TechniciansService,
    @Optional() private readonly notifications?: NotificationsService,
    @Optional() @InjectRepository(LeakReport) private readonly leakRepo?: Repository<LeakReport>,
    @Optional() @InjectRepository(DistributionPipeline) private readonly pipelineRepo?: Repository<DistributionPipeline>,
  ) {}

  private mapLeakSeverity(sev?: string | null): AlertSeverity {
    const s = (sev ?? '').toLowerCase();
    if (s === 'critical' || s === 'high') return 'critical';
    if (s === 'low') return 'info';
    return 'warning';
  }

  /**
   * Ensures every open distribution leak report (`reported`/`verified`) has a visible Alert
   * record and auto-acknowledges synced alerts once a leak is repaired.
   */
  async syncOpenLeakAlerts() {
    if (!this.leakRepo) return;
    try {
      const [leaks, existingAlerts, devices, pipelines] = await Promise.all([
        this.leakRepo.find().catch((): LeakReport[] => []),
        this.repo.find({ where: { category: 'distribution_leak' } }).catch((): Alert[] => []),
        this.deviceRepo ? this.deviceRepo.find().catch((): Device[] => []) : Promise.resolve([] as Device[]),
        this.pipelineRepo ? this.pipelineRepo.find().catch((): DistributionPipeline[] => []) : Promise.resolve([] as DistributionPipeline[]),
      ]);
      const alertByRule = new Map<string, Alert>();
      for (const a of existingAlerts) {
        if (a.ruleCode) alertByRule.set(a.ruleCode, a);
      }
      const devById = new Map(devices.map((d) => [d.id, d]));
      const devByMeter = new Map(devices.map((d) => [d.meterId, d]));
      const pipeById = new Map(pipelines.map((p) => [p.id, p]));

      for (const leak of leaks) {
        const ruleCode = `LEAK_REPORT_${leak.id}`;
        const existing = alertByRule.get(ruleCode);
        const isOpen = leak.status === 'reported' || leak.status === 'verified';

        if (isOpen && !existing) {
          const dev = leak.deviceId
            ? (devById.get(leak.deviceId) ?? devByMeter.get(leak.deviceId))
            : undefined;
          const pipe = leak.pipelineId ? pipeById.get(leak.pipelineId) : undefined;
          const reasonParts = [
            leak.operationalZone ? `Zone: ${leak.operationalZone}` : null,
            pipe ? `Pipeline: ${pipe.name} (${pipe.code})` : null,
            leak.estimatedLossLitersPerHour != null
              ? `Est. loss: ${leak.estimatedLossLitersPerHour} L/hr`
              : null,
          ].filter(Boolean);

          const saved = await this.repo.save(
            this.repo.create({
              deviceId: leak.deviceId || leak.pipelineId || leak.id,
              meterId: dev?.meterId || pipe?.code || leak.operationalZone || 'DIST-NETWORK',
              customerId: dev?.customerId ?? null,
              type: 'POSSIBLE_LEAK',
              category: 'distribution_leak',
              ruleCode,
              message:
                leak.description?.trim() ||
                `Distribution pipe leak reported (${leak.operationalZone || pipe?.name || 'Network'})`,
              detectionReason: reasonParts.length ? reasonParts.join(' · ') : null,
              severity: this.mapLeakSeverity(leak.severity),
              acknowledged: false,
              escalatedTicketId: leak.ticketId ?? null,
              createdAt: leak.reportedAt ?? leak.createdAt ?? new Date(),
            }),
          );
          alertByRule.set(ruleCode, saved);
        } else if (!isOpen && existing && !existing.acknowledged) {
          await this.repo
            .update(existing.id, {
              acknowledged: true,
              acknowledgedBy: 'System (Leak Repaired)',
              acknowledgedAt: leak.repairedAt ?? new Date(),
            })
            .catch(() => null);
        }
      }
    } catch {
      // Never break alert queries if leak_reports table is absent in isolated tests/migrations.
    }
  }

  async findAll(): Promise<EnrichedAlert[]> {
    await this.syncOpenLeakAlerts();
    const alerts = await this.repo.find({ order: { createdAt: 'DESC' } });
    if (!alerts.length) return alerts;

    const [devices, customers, pipelines, leaks] = await Promise.all([
      this.deviceRepo ? this.deviceRepo.find().catch((): Device[] => []) : Promise.resolve([] as Device[]),
      this.customerRepo ? this.customerRepo.find().catch((): Customer[] => []) : Promise.resolve([] as Customer[]),
      this.pipelineRepo ? this.pipelineRepo.find().catch((): DistributionPipeline[] => []) : Promise.resolve([] as DistributionPipeline[]),
      this.leakRepo ? this.leakRepo.find().catch((): LeakReport[] => []) : Promise.resolve([] as LeakReport[]),
    ]);
    const devByMeter = new Map(devices.map((d) => [d.meterId, d]));
    const devById = new Map(devices.map((d) => [d.id, d]));
    const custById = new Map(customers.map((c) => [c.id, c]));
    const pipeById = new Map(pipelines.map((p) => [p.id, p]));
    const pipeByCode = new Map(pipelines.map((p) => [p.code, p]));
    const leakById = new Map(leaks.map((l) => [l.id, l]));

    return alerts.map((a) => {
      const dev = devByMeter.get(a.meterId) ?? devById.get(a.deviceId);
      const leakId = a.ruleCode?.startsWith('LEAK_REPORT_')
        ? a.ruleCode.slice('LEAK_REPORT_'.length)
        : null;
      const leak = leakId ? leakById.get(leakId) : undefined;
      const pipe =
        (leak?.pipelineId ? pipeById.get(leak.pipelineId) : undefined) ??
        pipeById.get(a.deviceId) ??
        pipeByCode.get(a.meterId);
      const resolvedCustomerId = a.customerId ?? dev?.customerId ?? null;
      const cust = resolvedCustomerId ? custById.get(resolvedCustomerId) : undefined;
      return {
        ...a,
        zone: dev?.zone ?? pipe?.operationalZone ?? leak?.operationalZone ?? null,
        customerId: resolvedCustomerId,
        customerName: cust?.name ?? null,
      };
    });
  }

  async findForCustomer(customerId: string, meterId?: string | null): Promise<Alert[]> {
    const meterIds = new Set<string>();
    if (meterId?.trim()) meterIds.add(meterId.trim());

    if (this.customerRepo) {
      const cust = await this.customerRepo.findOneBy({ id: customerId }).catch(() => null);
      if (cust?.meterId?.trim()) meterIds.add(cust.meterId.trim());
    }
    if (this.deviceRepo) {
      const ownedDevices = await this.deviceRepo.find({ where: { customerId } }).catch(() => []);
      for (const dev of ownedDevices) {
        if (dev.meterId?.trim()) meterIds.add(dev.meterId.trim());
      }
    }

    const where: FindOptionsWhere<Alert>[] = [{ customerId }];
    for (const m of meterIds) {
      where.push({ meterId: m });
    }
    return this.repo.find({
      where,
      order: { createdAt: 'DESC' },
      take: 50,
    });
  }

  async findUnacknowledged() {
    await this.syncOpenLeakAlerts();
    return this.repo.find({ where: { acknowledged: false }, order: { createdAt: 'DESC' } });
  }

  findByMeterId(meterId: string) {
    return this.repo.find({ where: { meterId }, order: { createdAt: 'DESC' }, take: 20 });
  }

  count() {
    return this.repo.count();
  }

  async countUnacknowledged() {
    await this.syncOpenLeakAlerts();
    return this.repo.countBy({ acknowledged: false });
  }

  async countOpenCritical() {
    await this.syncOpenLeakAlerts();
    return this.repo.count({ where: { severity: 'critical', acknowledged: false } });
  }

  async acknowledge(id: string, adminName: string) {
    const alert = await this.repo.findOneBy({ id });
    if (!alert) throw new NotFoundException(`Alert ${id} not found`);
    await this.repo.update(id, {
      acknowledged: true,
      acknowledgedBy: adminName,
      acknowledgedAt: new Date(),
    });
    await this.audit?.record({
      actor: adminName || 'Admin',
      action: 'ALERT_ACKNOWLEDGED',
      category: 'ALERT',
      targetEntity: alert.meterId,
      details: `Acknowledged ${alert.severity} ${alert.type} alert (${alert.id})`,
      status: 'SUCCESS',
    });
    return this.repo.findOneBy({ id });
  }

  async escalate(
    id: string,
    adminName: string,
    body?: {
      type?: string;
      issue?: string;
      subject?: string;
      description?: string;
      priority?: 'High' | 'Medium' | 'Low';
      technicianId?: string | null;
      notes?: string;
      autoAcknowledge?: boolean;
    },
  ) {
    const alert = await this.repo.findOneBy({ id });
    if (!alert) throw new NotFoundException(`Alert ${id} not found`);

    if (alert.escalatedTicketId && this.ticketRepo) {
      const existing = await this.ticketRepo.findOneBy({ id: alert.escalatedTicketId }).catch(() => null);
      if (existing && (existing.status ?? '').toLowerCase() !== 'cancelled') {
        return { alert, ticket: existing, alreadyEscalated: true };
      }
    }

    const dev = this.deviceRepo
      ? (await this.deviceRepo.findOneBy({ meterId: alert.meterId }).catch(() => null)) ??
        (await this.deviceRepo.findOneBy({ id: alert.deviceId }).catch(() => null))
      : null;
    const customerId = alert.customerId ?? dev?.customerId ?? null;
    const cust =
      customerId && this.customerRepo
        ? await this.customerRepo.findOneBy({ id: customerId }).catch(() => null)
        : null;

    if (!this.ticketRepo) {
      throw new NotFoundException('Ticket repository unavailable for escalation');
    }

    const technicianId = body?.technicianId?.trim() || null;
    let technicianName: string | null = null;
    if (technicianId && this.technicians) {
      const tech = await this.technicians.findOne(technicianId).catch(() => null);
      if (!tech) {
        throw new NotFoundException(`Technician ${technicianId} not found`);
      }
      technicianName = tech.name ?? null;
    }

    const now = new Date();
    const defaultTicketType =
      alert.type === 'POSSIBLE_LEAK' || alert.category === 'possible_leak'
        ? 'LEAK'
        : alert.type === 'WATER_QUALITY'
          ? 'SENSOR'
          : alert.type === 'LOW_BATTERY'
            ? 'MAINTENANCE'
            : alert.type === 'VALVE_FAULT'
              ? 'VALVE'
              : 'SENSOR';
    const ticketType = body?.type?.trim() || defaultTicketType;
    const defaultPriority = alert.severity === 'critical' ? 'High' : 'Medium';
    const status = technicianId ? 'assigned' : 'pending';
    const defaultDescription = [
      alert.detectionReason || alert.message,
      alert.ruleCode ? `Rule: ${alert.ruleCode}` : null,
      dev?.zone ? `Zone: ${dev.zone}` : null,
      body?.notes ? `Admin notes: ${body.notes}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    const ticket = await this.ticketRepo.save(
      this.ticketRepo.create({
        customerId,
        customerName:
          cust?.name ?? (dev ? `Meter ${alert.meterId}` : 'Distribution Network'),
        customerAddress: cust?.address,
        deviceId: alert.meterId,
        type: ticketType,
        issue: body?.issue?.trim() || `[Alert Escalation] ${alert.message}`,
        subject: body?.subject?.trim() || body?.issue?.trim() || `[Alert] ${alert.message}`,
        description: body?.description?.trim() || defaultDescription,
        priority: body?.priority ?? defaultPriority,
        status,
        technicianId,
        technicianName,
        assignedAt: technicianId ? now : null,
        statusHistory: JSON.stringify([{ status, at: now.toISOString(), by: adminName }]),
      }),
    );

    if (technicianId && this.technicians) {
      const tech = await this.technicians.findOne(technicianId).catch(() => null);
      if (tech) {
        await this.technicians
          .update(technicianId, { currentJobCount: Math.max(0, (tech.currentJobCount ?? 0) + 1) })
          .catch(() => null);
      }
      await this.notifications?.create({
        userId: technicianId,
        audience: 'technician',
        type: 'ticket_assignment',
        title: 'New ticket assigned from Alert',
        message: `${ticket.type}: ${ticket.description ?? ticket.issue}`,
        relatedId: ticket.id,
      }).catch(() => null);
    }

    if (customerId) {
      await this.notifications?.create({
        userId: customerId,
        audience: 'customer',
        type: 'ticket_status',
        title: 'Support ticket created',
        message: technicianId
          ? `A support ticket was opened for your meter and assigned to ${technicianName ?? 'a technician'}.`
          : 'A support ticket was opened for your account by operations.',
        relatedId: ticket.id,
      }).catch(() => null);
    }

    await this.repo.update(id, {
      escalatedTicketId: ticket.id,
      ...(body?.autoAcknowledge !== false
        ? { acknowledged: true, acknowledgedBy: adminName, acknowledgedAt: now }
        : {}),
    });

    if (this.leakRepo && alert.ruleCode?.startsWith('LEAK_REPORT_')) {
      const leakId = alert.ruleCode.slice('LEAK_REPORT_'.length);
      await this.leakRepo.update({ id: leakId }, { ticketId: ticket.id }).catch(() => null);
    }

    await this.audit?.record({
      actor: adminName || 'Admin',
      action: 'ALERT_ESCALATED',
      category: 'ALERT',
      targetEntity: alert.id,
      details: `Escalated ${alert.type} alert on ${alert.meterId} to support ticket ${ticket.id}`,
      status: 'SUCCESS',
    });

    const updatedAlert = await this.repo.findOneBy({ id });
    return { alert: updatedAlert, ticket, alreadyEscalated: false };
  }

  async create(data: Partial<Alert>) {
    const alert = this.repo.create(data);
    return this.repo.save(alert);
  }

  /**
   * Creates an alert unless an unacknowledged alert of the same type/rule for this
   * meter was already raised in the last 30 minutes (prevents alert spam).
   * Returns the new alert, or null when skipped.
   */
  async createIfNotRecent(
    meterId: string,
    deviceId: string,
    type: AlertType,
    message: string,
    severity: AlertSeverity,
    meta?: {
      customerId?: string | null;
      category?: string | null;
      ruleCode?: string | null;
      detectionReason?: string | null;
    },
  ) {
    const recent = await this.repo.findOne({
      where: {
        meterId,
        type,
        ...(meta?.ruleCode ? { ruleCode: meta.ruleCode } : {}),
        acknowledged: false,
        createdAt: MoreThan(new Date(Date.now() - 30 * 60 * 1000)),
      },
    });
    if (recent) return null;
    return this.create({
      meterId,
      deviceId,
      type,
      message,
      severity,
      customerId: meta?.customerId ?? null,
      category: meta?.category ?? null,
      ruleCode: meta?.ruleCode ?? null,
      detectionReason: meta?.detectionReason ?? null,
    });
  }
}
