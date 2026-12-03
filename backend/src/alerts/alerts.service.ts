import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, MoreThan } from 'typeorm';
import { Alert, AlertType, AlertSeverity } from './alert.entity';
import { Device } from '../devices/device.entity';
import { Customer } from '../customers/customer.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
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
  ) {}

  async findAll(): Promise<EnrichedAlert[]> {
    const alerts = await this.repo.find({ order: { createdAt: 'DESC' } });
    if (!alerts.length || !this.deviceRepo) return alerts;

    const [devices, customers] = await Promise.all([
      this.deviceRepo.find(),
      this.customerRepo ? this.customerRepo.find() : Promise.resolve([]),
    ]);
    const devByMeter = new Map(devices.map((d) => [d.meterId, d]));
    const devById = new Map(devices.map((d) => [d.id, d]));
    const custById = new Map(customers.map((c) => [c.id, c]));

    return alerts.map((a) => {
      const dev = devByMeter.get(a.meterId) ?? devById.get(a.deviceId);
      const resolvedCustomerId = a.customerId ?? dev?.customerId ?? null;
      const cust = resolvedCustomerId ? custById.get(resolvedCustomerId) : undefined;
      return {
        ...a,
        zone: dev?.zone ?? null,
        customerId: resolvedCustomerId,
        customerName: cust?.name ?? null,
      };
    });
  }

  async findForCustomer(customerId: string, meterId?: string | null): Promise<Alert[]> {
    const all = await this.repo.find({ order: { createdAt: 'DESC' }, take: 50 });
    return all.filter(
      (a) => a.customerId === customerId || (meterId && a.meterId === meterId),
    );
  }

  findUnacknowledged() {
    return this.repo.find({ where: { acknowledged: false }, order: { createdAt: 'DESC' } });
  }

  findByMeterId(meterId: string) {
    return this.repo.find({ where: { meterId }, order: { createdAt: 'DESC' }, take: 20 });
  }

  count() {
    return this.repo.count();
  }

  countUnacknowledged() {
    return this.repo.countBy({ acknowledged: false });
  }

  countOpenCritical() {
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
      if (existing) return { alert, ticket: existing, alreadyEscalated: true };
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

    const now = new Date();
    const ticketType =
      alert.type === 'POSSIBLE_LEAK' || alert.category === 'possible_leak'
        ? 'LEAK'
        : alert.type === 'WATER_QUALITY'
          ? 'SENSOR'
          : alert.type === 'LOW_BATTERY'
            ? 'MAINTENANCE'
            : 'SENSOR';
    const defaultPriority = alert.severity === 'critical' ? 'High' : 'Medium';
    const status = body?.technicianId ? 'assigned' : 'pending';

    const ticket = await this.ticketRepo.save(
      this.ticketRepo.create({
        customerId,
        customerName: cust?.name ?? `Meter ${alert.meterId}`,
        customerAddress: cust?.address,
        deviceId: alert.meterId,
        type: ticketType,
        issue: `[Alert Escalation] ${alert.message}`,
        subject: `[Alert] ${alert.message}`,
        description: [
          alert.detectionReason || alert.message,
          alert.ruleCode ? `Rule: ${alert.ruleCode}` : null,
          dev?.zone ? `Zone: ${dev.zone}` : null,
          body?.notes ? `Admin notes: ${body.notes}` : null,
        ]
          .filter(Boolean)
          .join('\n'),
        priority: body?.priority ?? defaultPriority,
        status,
        technicianId: body?.technicianId ?? null,
        assignedAt: body?.technicianId ? now : null,
        statusHistory: JSON.stringify([{ status, at: now.toISOString(), by: adminName }]),
      }),
    );

    await this.repo.update(id, {
      escalatedTicketId: ticket.id,
      ...(body?.autoAcknowledge !== false
        ? { acknowledged: true, acknowledgedBy: adminName, acknowledgedAt: now }
        : {}),
    });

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
