import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Bill } from '../billing/bill.entity';
import { Payment } from '../payments/payment.entity';
import { Device } from '../devices/device.entity';
import { Alert } from '../alerts/alert.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { NrwReport } from '../nrw/nrw-report.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { Technician } from '../technicians/technician.entity';

export type ReportType =
  | 'financial'
  | 'nrw'
  | 'consumption'
  | 'water_quality'
  | 'technician_sla';

export type ExportFormat = 'csv' | 'xlsx' | 'pdf';

@Injectable()
export class ReportsService {
  constructor(
    @InjectRepository(Bill) private readonly billRepo: Repository<Bill>,
    @InjectRepository(Payment) private readonly paymentRepo: Repository<Payment>,
    @InjectRepository(Device) private readonly deviceRepo: Repository<Device>,
    @InjectRepository(Alert) private readonly alertRepo: Repository<Alert>,
    @InjectRepository(SupportTicket) private readonly ticketRepo: Repository<SupportTicket>,
    @InjectRepository(DeviceReading) private readonly readingRepo: Repository<DeviceReading>,
    @InjectRepository(NrwReport) private readonly nrwRepo: Repository<NrwReport>,
    @InjectRepository(LeakReport) private readonly leakRepo: Repository<LeakReport>,
    @InjectRepository(Technician) private readonly techRepo: Repository<Technician>,
  ) {}

  async getExecutiveKpis() {
    const [bills, payments, devices, alerts, tickets, nrwReports, leaks] = await Promise.all([
      this.billRepo.find(),
      this.paymentRepo.find(),
      this.deviceRepo.find(),
      this.alertRepo.find({ where: { acknowledged: false } as any }),
      this.ticketRepo.find(),
      this.nrwRepo.find(),
      this.leakRepo.find(),
    ]);

    const billedEtb = bills
      .filter((b) => b.status !== 'cancelled')
      .reduce((s, b) => s + Number(b.amountEtb || 0), 0);
    const collectedEtb = payments
      .filter((p) => ['verified', 'paid'].includes((p.status ?? '').toLowerCase()))
      .reduce((s, p) => s + Number(p.amount || 0), 0);

    const online = devices.filter((d) => d.connectivity === 'ONLINE').length;
    const meterOnlinePct =
      devices.length > 0 ? Math.round((online / devices.length) * 1000) / 10 : 0;

    const utilityNrw = nrwReports
      .filter((r) => !r.operationalZone && r.periodType === 'monthly')
      .sort((a, b) => b.periodKey.localeCompare(a.periodKey))[0];

    const openLeaks = leaks.filter((l) => l.status === 'reported' || l.status === 'verified');
    const openLeakRuleCodes = new Set(openLeaks.map((l) => `LEAK_REPORT_${l.id}`));
    const activeLeakAlerts =
      alerts.filter(
        (a) =>
          ['POSSIBLE_LEAK', 'HIGH_USAGE'].includes((a.type ?? '').toUpperCase()) &&
          a.category !== 'distribution_leak' &&
          !(a.ruleCode && openLeakRuleCodes.has(a.ruleCode)),
      ).length + openLeaks.length;

    const openTickets = tickets.filter(
      (t) => !['resolved', 'closed', 'cancelled'].includes((t.status ?? '').toLowerCase()),
    );
    const resolved = tickets.filter((t) =>
      ['resolved', 'closed'].includes((t.status ?? '').toLowerCase()),
    );
    const ticketSlaPct =
      tickets.length > 0
        ? Math.round((resolved.length / tickets.length) * 1000) / 10
        : 100;

    return {
      revenueCollectedEtb: Math.round(collectedEtb * 100) / 100,
      revenueBilledEtb: Math.round(billedEtb * 100) / 100,
      collectionRatePct:
        billedEtb > 0 ? Math.round((collectedEtb / billedEtb) * 1000) / 10 : 0,
      activeNrwPercentage: utilityNrw?.nrwPercentage ?? null,
      activeNrwPeriodKey: utilityNrw?.periodKey ?? null,
      activeLeakAlerts,
      meterOnlinePct,
      metersOnline: online,
      metersTotal: devices.length,
      ticketSlaPct,
      openTickets: openTickets.length,
      generatedAt: new Date().toISOString(),
    };
  }

  async buildReportRows(type: ReportType, periodKey?: string): Promise<{
    title: string;
    columns: string[];
    rows: Array<Record<string, string | number | null>>;
  }> {
    switch (type) {
      case 'financial':
        return this.financialRows(periodKey);
      case 'nrw':
        return this.nrwRows(periodKey);
      case 'consumption':
        return this.consumptionRows(periodKey);
      case 'water_quality':
        return this.waterQualityRows();
      case 'technician_sla':
        return this.technicianSlaRows();
      default:
        throw new BadRequestException(`Unsupported report type: ${type}`);
    }
  }

  async exportReport(type: ReportType, format: ExportFormat, periodKey?: string) {
    const { title, columns, rows } = await this.buildReportRows(type, periodKey);
    if (format === 'csv') {
      return {
        contentType: 'text/csv; charset=utf-8',
        filename: `${type}-${periodKey || 'all'}.csv`,
        body: Buffer.from(this.toCsv(columns, rows), 'utf8'),
      };
    }
    if (format === 'xlsx') {
      const body = await this.toXlsx(title, columns, rows);
      return {
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        filename: `${type}-${periodKey || 'all'}.xlsx`,
        body,
      };
    }
    if (format === 'pdf') {
      const body = await this.toPdf(title, columns, rows);
      return {
        contentType: 'application/pdf',
        filename: `${type}-${periodKey || 'all'}.pdf`,
        body,
      };
    }
    throw new BadRequestException('format must be csv, xlsx, or pdf');
  }

  private async financialRows(periodKey?: string) {
    const bills = await this.billRepo.find({ order: { createdAt: 'DESC' } as any });
    const filtered = periodKey
      ? bills.filter((b) => (b.billingPeriod ?? '').startsWith(periodKey))
      : bills;
    return {
      title: `Financial Report${periodKey ? ` (${periodKey})` : ''}`,
      columns: [
        'billingPeriod',
        'customerName',
        'usageLiters',
        'amountEtb',
        'status',
        'isEstimated',
      ],
      rows: filtered.map((b) => ({
        billingPeriod: b.billingPeriod,
        customerName: b.customerName,
        usageLiters: b.usageLiters,
        amountEtb: b.amountEtb,
        status: b.status,
        isEstimated: b.isEstimated ? 'yes' : 'no',
      })),
    };
  }

  private async nrwRows(periodKey?: string) {
    let reports = await this.nrwRepo.find({ order: { periodKey: 'DESC' } as any });
    if (periodKey) reports = reports.filter((r) => r.periodKey === periodKey);
    return {
      title: `NRW Water Balance${periodKey ? ` (${periodKey})` : ''}`,
      columns: [
        'periodType',
        'periodKey',
        'operationalZone',
        'systemInputLiters',
        'billedAuthorizedLiters',
        'unbilledAuthorizedLiters',
        'apparentLossesLiters',
        'physicalLossesLiters',
        'nrwLiters',
        'nrwPercentage',
      ],
      rows: reports.map((r) => ({
        periodType: r.periodType,
        periodKey: r.periodKey,
        operationalZone: r.operationalZone ?? 'Utility-wide',
        systemInputLiters: r.systemInputLiters,
        billedAuthorizedLiters: r.billedAuthorizedLiters,
        unbilledAuthorizedLiters: r.unbilledAuthorizedLiters,
        apparentLossesLiters: r.apparentLossesLiters,
        physicalLossesLiters: r.physicalLossesLiters,
        nrwLiters: r.nrwLiters,
        nrwPercentage: r.nrwPercentage,
      })),
    };
  }

  private async consumptionRows(periodKey?: string) {
    const bills = await this.billRepo.find();
    const filtered = periodKey
      ? bills.filter((b) => (b.billingPeriod ?? '').startsWith(periodKey))
      : bills;
    const byZone = new Map<string, { usageLiters: number; bills: number }>();
    // Without joining customers here, aggregate by billing period
    for (const b of filtered) {
      const key = b.billingPeriod || 'unknown';
      const cur = byZone.get(key) ?? { usageLiters: 0, bills: 0 };
      cur.usageLiters += Number(b.usageLiters || 0);
      cur.bills += 1;
      byZone.set(key, cur);
    }
    return {
      title: `Consumption Report${periodKey ? ` (${periodKey})` : ''}`,
      columns: ['billingPeriod', 'totalUsageLiters', 'billCount'],
      rows: Array.from(byZone.entries()).map(([billingPeriod, v]) => ({
        billingPeriod,
        totalUsageLiters: v.usageLiters,
        billCount: v.bills,
      })),
    };
  }

  private async waterQualityRows() {
    const readings = await this.readingRepo.find({
      order: { timestamp: 'DESC' } as any,
      take: 200,
    });
    return {
      title: 'Water Quality Compliance Sample',
      columns: [
        'meterId',
        'timestamp',
        'turbidityNtu',
        'ph',
        'conductivityUsCm',
        'residualChlorineMgL',
        'temperatureC',
      ],
      rows: readings.map((r) => ({
        meterId: r.meterId,
        timestamp: r.timestamp ? new Date(r.timestamp).toISOString() : null,
        turbidityNtu: r.turbidityNtu,
        ph: (r as any).ph ?? null,
        conductivityUsCm: (r as any).conductivityUsCm ?? null,
        residualChlorineMgL: (r as any).residualChlorineMgL ?? null,
        temperatureC: (r as any).temperatureC ?? null,
      })),
    };
  }

  private async technicianSlaRows() {
    const [tickets, techs] = await Promise.all([
      this.ticketRepo.find(),
      this.techRepo.find(),
    ]);
    const techById = new Map(techs.map((t) => [t.id, t]));
    const byTech = new Map<
      string,
      { name: string; assigned: number; resolved: number; open: number }
    >();

    for (const t of tickets) {
      if (!t.technicianId) continue;
      const tech = techById.get(t.technicianId);
      const cur = byTech.get(t.technicianId) ?? {
        name: tech?.name ?? t.technicianName ?? t.technicianId,
        assigned: 0,
        resolved: 0,
        open: 0,
      };
      cur.assigned += 1;
      if (['resolved', 'closed'].includes((t.status ?? '').toLowerCase())) cur.resolved += 1;
      else if (!['cancelled'].includes((t.status ?? '').toLowerCase())) cur.open += 1;
      byTech.set(t.technicianId, cur);
    }

    return {
      title: 'Technician SLA Report',
      columns: ['technician', 'assigned', 'resolved', 'open', 'resolutionRatePct'],
      rows: Array.from(byTech.values()).map((v) => ({
        technician: v.name,
        assigned: v.assigned,
        resolved: v.resolved,
        open: v.open,
        resolutionRatePct:
          v.assigned > 0 ? Math.round((v.resolved / v.assigned) * 1000) / 10 : 0,
      })),
    };
  }

  private toCsv(
    columns: string[],
    rows: Array<Record<string, string | number | null>>,
  ): string {
    const escape = (v: any) => {
      const s = v == null ? '' : String(v);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [columns.join(',')];
    for (const row of rows) {
      lines.push(columns.map((c) => escape(row[c])).join(','));
    }
    return lines.join('\n');
  }

  private async toXlsx(
    title: string,
    columns: string[],
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Buffer> {
    let ExcelJS: any;
    try {
      ExcelJS = require('exceljs');
    } catch {
      throw new BadRequestException('exceljs is not installed on this server');
    }
    const wb = new ExcelJS.Workbook();
    wb.creator = 'AquaSense';
    const sheet = wb.addWorksheet(title.slice(0, 31) || 'Report');
    sheet.addRow(columns);
    for (const row of rows) {
      sheet.addRow(columns.map((c) => row[c] ?? ''));
    }
    sheet.getRow(1).font = { bold: true };
    const buffer = await wb.xlsx.writeBuffer();
    return Buffer.from(buffer);
  }

  private async toPdf(
    title: string,
    columns: string[],
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Buffer> {
    let PDFDocument: any;
    try {
      PDFDocument = require('pdfkit');
    } catch {
      throw new BadRequestException('pdfkit is not installed on this server');
    }
    return new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks: Buffer[] = [];
      doc.on('data', (c: Buffer) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(16).text(title, { underline: true });
      doc.moveDown();
      doc.fontSize(9).fillColor('#334155');
      doc.text(`Generated ${new Date().toISOString()}`);
      doc.moveDown();

      const header = columns.join(' | ');
      doc.font('Helvetica-Bold').text(header);
      doc.moveDown(0.5);
      doc.font('Helvetica');
      for (const row of rows.slice(0, 80)) {
        const line = columns.map((c) => (row[c] == null ? '' : String(row[c]))).join(' | ');
        doc.text(line, { width: 520 });
      }
      if (rows.length > 80) {
        doc.moveDown();
        doc.text(`… ${rows.length - 80} more rows truncated in PDF preview`);
      }
      doc.end();
    });
  }
}
