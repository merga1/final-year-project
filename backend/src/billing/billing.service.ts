import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Bill } from './bill.entity';
import { BillAdjustment } from './bill-adjustment.entity';
import { BillDispute } from './bill-dispute.entity';
import { MeterLifecycleEvent } from '../devices/meter-lifecycle-event.entity';
import { UpdateBillDto } from './dto/update-bill.dto';
import {
  CreateBillAdjustmentDto,
  GenerateCustomerBillDto,
  ResolveBillDisputeDto,
  RunMonthlyBillingDto,
} from './dto/tariff-billing.dto';
import { NotificationsService } from '../notifications/notifications.service';
import { TariffService } from './tariff.service';
import { ReadingsService } from '../readings/readings.service';
import { CustomersService } from '../customers/customers.service';
import { AuditService } from '../audit/audit.service';

export const DEFAULT_GRACE_PERIOD_DAYS = 5;
export const DEFAULT_FALLBACK_ESTIMATE_LITERS = 1500;

const round2 = (n: number) => Math.round(n * 100) / 100;

export function calculateDueDate(periodEnd: Date | string, graceDays = DEFAULT_GRACE_PERIOD_DAYS): string {
  const d = new Date(periodEnd);
  d.setUTCDate(d.getUTCDate() + graceDays);
  return d.toISOString();
}

export function normalizeBillingPeriodKey(periodStart: string, periodEnd: string): string {
  const start = (periodStart ?? '').trim().slice(0, 10);
  const end = (periodEnd ?? '').trim().slice(0, 10);
  if (start.length >= 7 && end.length >= 7 && start.slice(0, 7) === end.slice(0, 7)) {
    return start.slice(0, 7);
  }
  return `${start}..${end}`;
}

export function getPreviousMonthBounds(referenceDate = new Date()): {
  periodStart: string;
  periodEnd: string;
  billingPeriod: string;
} {
  const year = referenceDate.getUTCFullYear();
  const month = referenceDate.getUTCMonth(); // 0..11; previous month is month - 1
  const prevStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
  const prevEnd = new Date(Date.UTC(year, month, 0, 23, 59, 59));
  const periodStart = prevStart.toISOString().slice(0, 10);
  const periodEnd = prevEnd.toISOString().slice(0, 10);
  return {
    periodStart,
    periodEnd,
    billingPeriod: periodStart.slice(0, 7),
  };
}

function isUniqueViolation(err: any): boolean {
  const code = err?.code ?? err?.driverError?.code;
  const msg = String(err?.message ?? '');
  return (
    code === '23505' ||
    code === 'SQLITE_CONSTRAINT' ||
    code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    msg.toLowerCase().includes('unique constraint') ||
    msg.toLowerCase().includes('duplicate key')
  );
}

@Injectable()
export class BillingService {
  constructor(
    @InjectRepository(Bill)
    private readonly repo: Repository<Bill>,
    @InjectRepository(BillAdjustment)
    private readonly adjustmentRepo: Repository<BillAdjustment>,
    @InjectRepository(BillDispute)
    private readonly disputeRepo: Repository<BillDispute>,
    private readonly tariffService: TariffService,
    private readonly readings: ReadingsService,
    private readonly customers: CustomersService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly audit?: AuditService,
    @Optional() @InjectRepository(MeterLifecycleEvent) private readonly lifecycleRepo?: Repository<MeterLifecycleEvent>,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  findByCustomer(customerId: string) {
    return this.repo.find({ where: { customerId }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string) {
    const bill = await this.repo.findOneBy({ id });
    if (!bill) throw new NotFoundException('Bill not found');
    return bill;
  }

  async findOneWithDetails(id: string) {
    const bill = await this.findOne(id);
    const [adjustments, disputes] = await Promise.all([
      this.adjustmentRepo.find({ where: { billId: id }, order: { createdAt: 'DESC' } }),
      this.disputeRepo.find({ where: { billId: id }, order: { createdAt: 'DESC' } }),
    ]);
    return { ...bill, adjustments, disputes };
  }

  async findByCustomerAndPeriod(customerId: string, billingPeriod: string) {
    return this.repo.findOneBy({ customerId, billingPeriod });
  }

  async create(data: Partial<Bill>) {
    const billingPeriod =
      data.billingPeriod?.trim() ||
      (data.periodStart && data.periodEnd
        ? normalizeBillingPeriodKey(data.periodStart, data.periodEnd)
        : null);

    if (data.customerId && billingPeriod) {
      const existing = await this.findByCustomerAndPeriod(data.customerId, billingPeriod);
      if (existing) {
        throw new ConflictException(
          `A bill already exists for customer ${data.customerId} in billing period ${billingPeriod}`,
        );
      }
    }

    const bill = this.repo.create({
      ...data,
      billingPeriod,
    });

    try {
      return await this.repo.save(bill);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          `Duplicate bill rejected for customer ${data.customerId} in billing period ${billingPeriod}`,
        );
      }
      throw err;
    }
  }

  async update(id: string, data: UpdateBillDto) {
    const before = await this.findOne(id);
    const patch: Partial<Bill> = { ...data };
    if (data.status === 'paid' && !before.paidAt) {
      patch.paidAt = new Date();
    }
    if (Object.keys(patch).length) {
      await this.repo.update(id, patch);
      await this.audit?.record({
        actor: 'System/Admin',
        action: 'BILL_UPDATED',
        category: 'BILLING',
        targetEntity: id,
        details: `Updated bill fields (${Object.keys(patch).join(', ')})${patch.status ? ` -> status=${patch.status}` : ''}`,
        status: 'SUCCESS',
      });
    }
    const updated = await this.findOne(id);
    if (data.status && data.status !== before.status && updated.customerId) {
      const status = data.status.toLowerCase();
      await this.notifications.create({
        userId: updated.customerId,
        audience: 'customer',
        type: status === 'paid' ? 'payment_confirmed' : 'bill_status',
        title:
          status === 'paid'
            ? 'Water bill paid'
            : status === 'overdue'
              ? 'Water bill overdue'
              : 'Water bill updated',
        message:
          status === 'paid'
            ? `Your bill of ETB ${updated.amountEtb.toFixed(2)} has been marked as paid.`
            : status === 'overdue'
              ? `Your bill of ETB ${updated.amountEtb.toFixed(2)} is overdue. Please pay promptly.`
              : `Your bill status is now ${status}.`,
        relatedId: updated.id,
      });
    }
    return updated;
  }

  /**
   * Computes historical average daily usage from past non-estimated bills to estimate
   * missing meter-reading periods cleanly without producing bogus zero-consumption bills.
   */
  private async estimatePeriodUsage(
    customerId: string,
    periodStart: string,
    periodEnd: string,
    fallbackEstimateLiters = DEFAULT_FALLBACK_ESTIMATE_LITERS,
  ): Promise<{ liters: number; reason: string }> {
    const priorBills = (await this.findByCustomer(customerId))
      .filter((b) => !b.isEstimated && b.status !== 'cancelled' && b.usageLiters > 0)
      .slice(0, 3);

    const startMs = new Date(periodStart).getTime();
    const endMs = new Date(periodEnd).getTime();
    const periodDays = Math.max(1, Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1);

    if (priorBills.length > 0) {
      let totalUsage = 0;
      let totalDays = 0;
      for (const b of priorBills) {
        const bStart = new Date(b.periodStart).getTime();
        const bEnd = new Date(b.periodEnd).getTime();
        const bDays = Math.max(1, Math.round((bEnd - bStart) / (24 * 60 * 60 * 1000)) + 1);
        totalUsage += Number(b.usageLiters) || 0;
        totalDays += bDays;
      }
      const dailyAvg = totalDays > 0 ? totalUsage / totalDays : 0;
      const estimated = Math.max(100, Math.round(dailyAvg * periodDays));
      return {
        liters: estimated,
        reason: `Missing meter readings for period — estimated from average of last ${priorBills.length} metered billing period(s)`,
      };
    }

    return {
      liters: fallbackEstimateLiters,
      reason: 'Missing meter readings and no prior history — applied default category baseline estimate',
    };
  }

  /**
   * Resolves net water consumption for a period from telemetry, accounting for
   * meter replacements/rollover and falling back cleanly to explicit estimation when readings are absent.
   */
  async resolveCustomerPeriodConsumption(params: {
    customerId: string;
    meterId?: string | null;
    periodStart: string;
    periodEnd: string;
    explicitPreviousReading?: number;
    explicitCurrentReading?: number;
    replacedMeterRolloverLiters?: number;
    allowEstimate?: boolean;
    fallbackEstimateLiters?: number;
  }): Promise<{
    previousReading: number;
    currentReading: number;
    replacedMeterRolloverLiters: number;
    netUsageLiters: number;
    isEstimated: boolean;
    estimationReason: string | null;
  }> {
    const rollover = Math.max(0, Number(params.replacedMeterRolloverLiters) || 0);

    // Explicit reading inputs (e.g. manual audit/sync invocation)
    if (
      params.explicitPreviousReading !== undefined &&
      params.explicitCurrentReading !== undefined
    ) {
      const delta =
        params.explicitCurrentReading >= params.explicitPreviousReading
          ? params.explicitCurrentReading - params.explicitPreviousReading
          : params.explicitCurrentReading; // reset / new meter assumed from 0 if no explicit rollover
      return {
        previousReading: params.explicitPreviousReading,
        currentReading: params.explicitCurrentReading,
        replacedMeterRolloverLiters: rollover,
        netUsageLiters: round2(Math.max(0, delta + rollover)),
        isEstimated: false,
        estimationReason: null,
      };
    }

    const fromDate = new Date(`${params.periodStart.slice(0, 10)}T00:00:00.000Z`);
    const toDate = new Date(`${params.periodEnd.slice(0, 10)}T23:59:59.999Z`);

    // Auto-compute rollover liters from MeterLifecycleEvent when this meter replaced an older meter during the period.
    let effectiveRollover = rollover;
    let hasReplacementInPeriod = false;
    if (params.replacedMeterRolloverLiters === undefined && params.meterId && this.lifecycleRepo) {
      const replacementEvents = await this.lifecycleRepo.find({
        where: { eventType: 'replaced', newMeterId: params.meterId },
        order: { occurredAt: 'DESC' },
      });
      const periodReplacement = replacementEvents.find((ev) => {
        const ts = new Date(ev.occurredAt).getTime();
        return ts >= fromDate.getTime() && ts <= toDate.getTime();
      });
      if (periodReplacement) {
        hasReplacementInPeriod = true;
        const oldFinal = Number(periodReplacement.finalReadingLiters ?? 0);
        const oldPrior = await this.readings.findLatestBefore(periodReplacement.meterId, fromDate);
        let oldBaseline = oldPrior ? Number(oldPrior.totalUsageLiters) : 0;
        if (!oldPrior) {
          const oldRows = await this.readings.findBetweenForMeter(periodReplacement.meterId, fromDate, toDate);
          if (oldRows.length) oldBaseline = Number(oldRows[0].totalUsageLiters);
        }
        effectiveRollover = Math.max(0, round2(oldFinal - oldBaseline));
      }
    }

    if (params.meterId) {
      const periodRows = await this.readings.findBetweenForMeter(params.meterId, fromDate, toDate);
      const priorReading = await this.readings.findLatestBefore(params.meterId, fromDate);

      if (periodRows.length >= 2 || (periodRows.length === 1 && (priorReading || hasReplacementInPeriod))) {
        const previousReading = priorReading
          ? Number(priorReading.totalUsageLiters)
          : hasReplacementInPeriod
            ? 0
            : Number(periodRows[0].totalUsageLiters);
        const currentReading = Number(periodRows[periodRows.length - 1].totalUsageLiters);

        let netUsage = 0;
        if (currentReading >= previousReading && !hasReplacementInPeriod) {
          netUsage = currentReading - previousReading + effectiveRollover;
        } else {
          // Meter replacement rollover: old meter consumed `effectiveRollover` + new meter consumed from 0 to `currentReading`
          netUsage = (hasReplacementInPeriod ? currentReading : currentReading) + effectiveRollover;
        }

        return {
          previousReading,
          currentReading,
          replacedMeterRolloverLiters: effectiveRollover,
          netUsageLiters: round2(Math.max(0, netUsage)),
          isEstimated: false,
          estimationReason: null,
        };
      }
    }

    if (params.allowEstimate === false) {
      throw new BadRequestException(
        `Insufficient meter readings for customer ${params.customerId} between ${params.periodStart} and ${params.periodEnd}`,
      );
    }

    const est = await this.estimatePeriodUsage(
      params.customerId,
      params.periodStart,
      params.periodEnd,
      params.fallbackEstimateLiters,
    );

    return {
      previousReading: 0,
      currentReading: 0,
      replacedMeterRolloverLiters: rollover,
      netUsageLiters: est.liters,
      isEstimated: true,
      estimationReason: est.reason,
    };
  }

  /**
   * Generates a bill using applicable customer-category progressive tariff blocks,
   * fixed charge, grace period, and duplicate protection.
   */
  async generateBillForCustomer(dto: GenerateCustomerBillDto & { fallbackEstimateLiters?: number }) {
    const customer = await this.customers.findOne(dto.customerId);
    const billingPeriod = normalizeBillingPeriodKey(dto.periodStart, dto.periodEnd);

    const existing = await this.findByCustomerAndPeriod(customer.id, billingPeriod);
    if (existing) {
      return { created: false, skippedDuplicate: true, bill: existing };
    }

    const consumption = await this.resolveCustomerPeriodConsumption({
      customerId: customer.id,
      meterId: customer.meterId,
      periodStart: dto.periodStart,
      periodEnd: dto.periodEnd,
      explicitPreviousReading: dto.previousCumulativeLiters,
      explicitCurrentReading: dto.currentCumulativeLiters,
      replacedMeterRolloverLiters: dto.replacedMeterRolloverLiters,
      allowEstimate: dto.allowEstimate ?? true,
      fallbackEstimateLiters: dto.fallbackEstimateLiters,
    });

    const tariff = await this.tariffService.resolveApplicableTariff(
      customer.category || 'residential',
      dto.periodEnd,
    );
    const calc = this.tariffService.calculateCharges(tariff, consumption.netUsageLiters);

    const graceDays = dto.graceDays ?? DEFAULT_GRACE_PERIOD_DAYS;
    const dueDate = `${dto.periodEnd.slice(0, 10)}T23:59:59.000Z`;
    const graceUntil = calculateDueDate(dueDate, graceDays);

    let saved: Bill;
    try {
      saved = await this.create({
        customerId: customer.id,
        customerName: customer.name,
        billingPeriod,
        tariffId: tariff?.id ?? null,
        tariffSnapshot: calc.snapshot,
        previousReading: consumption.previousReading,
        currentReading: consumption.currentReading,
        replacedMeterRolloverLiters: consumption.replacedMeterRolloverLiters,
        usageLiters: consumption.netUsageLiters,
        fixedChargeEtb: calc.fixedChargeEtb,
        consumptionChargeEtb: calc.consumptionChargeEtb,
        adjustmentEtb: 0,
        amountEtb: calc.totalAmountEtb,
        rate: calc.effectiveRatePer100L,
        isEstimated: consumption.isEstimated,
        estimationReason: consumption.estimationReason,
        status: 'pending',
        periodStart: dto.periodStart.slice(0, 10),
        periodEnd: dto.periodEnd.slice(0, 10),
        dueDate,
        graceUntil,
        paidAt: null,
      });
    } catch (err) {
      if (err instanceof ConflictException) {
        const concurrent = await this.findByCustomerAndPeriod(customer.id, billingPeriod);
        if (concurrent) return { created: false, skippedDuplicate: true, bill: concurrent };
      }
      throw err;
    }

    const estNotice = consumption.isEstimated ? ' (Estimated bill due to missing readings)' : '';
    await this.notifications.create({
      userId: customer.id,
      audience: 'customer',
      type: 'bill_generated',
      title: consumption.isEstimated ? 'Estimated water bill issued' : 'New water bill issued',
      message: `Your ${billingPeriod} bill of ETB ${saved.amountEtb.toFixed(2)} for ${saved.usageLiters} L is ready${estNotice}.`,
      relatedId: saved.id,
    });

    return { created: true, skippedDuplicate: false, bill: saved };
  }

  /**
   * Automated monthly billing run (idempotent). Skips already-billed customers
   * without failing the batch and marks overdue bills past their grace window.
   */
  async runMonthlyBilling(dto: RunMonthlyBillingDto = {}) {
    const bounds =
      dto.periodStart && dto.periodEnd
        ? {
            periodStart: dto.periodStart.slice(0, 10),
            periodEnd: dto.periodEnd.slice(0, 10),
            billingPeriod: normalizeBillingPeriodKey(dto.periodStart, dto.periodEnd),
          }
        : getPreviousMonthBounds();

    const allCustomers = await this.customers.findAll();
    const eligible = allCustomers.filter(
      (c) => c.role !== 'admin' && c.accountStatus === 'active' && Boolean(c.meterId),
    );

    const summary = {
      billingPeriod: bounds.billingPeriod,
      periodStart: bounds.periodStart,
      periodEnd: bounds.periodEnd,
      eligibleCustomers: eligible.length,
      createdCount: 0,
      estimatedCount: 0,
      skippedDuplicatesCount: 0,
      errors: [] as Array<{ customerId: string; error: string }>,
    };

    for (const customer of eligible) {
      try {
        const res = await this.generateBillForCustomer({
          customerId: customer.id,
          periodStart: bounds.periodStart,
          periodEnd: bounds.periodEnd,
          graceDays: dto.graceDays,
          allowEstimate: dto.allowEstimate ?? true,
          fallbackEstimateLiters: dto.fallbackEstimateLiters,
        });
        if (res.skippedDuplicate) {
          summary.skippedDuplicatesCount += 1;
        } else if (res.created) {
          summary.createdCount += 1;
          if (res.bill.isEstimated) summary.estimatedCount += 1;
        }
      } catch (err: any) {
        summary.errors.push({
          customerId: customer.id,
          error: err?.message || 'Unknown billing error',
        });
      }
    }

    const overdueCount = await this.markOverdueBills();
    await this.audit?.record({
      actor: 'System/Admin',
      action: 'MONTHLY_BILLING_RUN',
      category: 'BILLING',
      targetEntity: bounds.billingPeriod,
      details: `Billing period ${bounds.billingPeriod}: created=${summary.createdCount}, estimated=${summary.estimatedCount}, skippedDuplicates=${summary.skippedDuplicatesCount}, overdue=${overdueCount}`,
      status: summary.errors.length > 0 ? 'WARNING' : 'SUCCESS',
    });
    return { ...summary, overdueMarkedCount: overdueCount };
  }

  /** Transitions unpaid `pending` bills past `graceUntil` (or `dueDate`) to `overdue`. */
  async markOverdueBills(asOf = new Date()): Promise<number> {
    const pendingBills = await this.repo.find({ where: { status: 'pending' } });
    const nowMs = asOf.getTime();
    let count = 0;

    for (const bill of pendingBills) {
      const cutoffStr = bill.graceUntil || bill.dueDate;
      const cutoffMs = new Date(cutoffStr).getTime();
      if (Number.isFinite(cutoffMs) && cutoffMs < nowMs) {
        await this.repo.update(bill.id, { status: 'overdue' });
        count += 1;
        if (bill.customerId) {
          await this.notifications
            .create({
              userId: bill.customerId,
              audience: 'customer',
              type: 'bill_overdue',
              title: 'Water bill overdue',
              message: `Your ${bill.billingPeriod || 'water'} bill of ETB ${bill.amountEtb.toFixed(2)} is past its grace period.`,
              relatedId: bill.id,
            })
            .catch(() => undefined);
        }
      }
    }

    return count;
  }

  /** Backward-compatible cumulative helper preserving idempotency. */
  async generateFromCumulativeReadings(params: {
    customerId: string;
    customerName: string;
    currentCumulativeLiters: number;
    previousCumulativeLiters: number;
    rate?: number;
    periodStart: string;
    periodEnd: string;
    graceDays?: number;
  }) {
    const billingPeriod = normalizeBillingPeriodKey(params.periodStart, params.periodEnd);
    const existing = await this.findByCustomerAndPeriod(params.customerId, billingPeriod);
    if (existing) {
      return existing;
    }

    const netUsageLiters = Math.max(0, params.currentCumulativeLiters - params.previousCumulativeLiters);
    const rate = params.rate ?? 5;
    const amountEtb = Math.round((netUsageLiters * rate) / 100);
    const dueDate = calculateDueDate(params.periodEnd, params.graceDays ?? DEFAULT_GRACE_PERIOD_DAYS);

    let saved: Bill;
    try {
      saved = await this.create({
        customerId: params.customerId,
        customerName: params.customerName,
        billingPeriod,
        previousReading: params.previousCumulativeLiters,
        currentReading: params.currentCumulativeLiters,
        usageLiters: netUsageLiters,
        consumptionChargeEtb: amountEtb,
        fixedChargeEtb: 0,
        adjustmentEtb: 0,
        amountEtb,
        rate,
        status: 'pending',
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        dueDate,
        graceUntil: dueDate,
      });
    } catch (err) {
      if (err instanceof ConflictException) {
        const concurrent = await this.findByCustomerAndPeriod(params.customerId, billingPeriod);
        if (concurrent) return concurrent;
      }
      throw err;
    }

    await this.notifications.create({
      userId: params.customerId,
      audience: 'customer',
      type: 'bill_generated',
      title: 'New water bill issued',
      message: `A new bill of ETB ${amountEtb.toFixed(2)} for ${netUsageLiters} L is ready for payment.`,
      relatedId: saved.id,
    });
    return saved;
  }

  // ── Bill Adjustments & Reconciliation ──────────────────────────────────────

  async addAdjustment(billId: string, dto: CreateBillAdjustmentDto, adminId: string) {
    const bill = await this.findOne(billId);
    if (bill.status === 'cancelled') {
      throw new BadRequestException('Cannot adjust a cancelled bill');
    }

    const signedDelta = dto.type === 'credit' ? -Math.abs(dto.amountEtb) : Math.abs(dto.amountEtb);
    let nextAmountEtb = round2(Math.max(0, (bill.amountEtb || 0) + signedDelta));
    let nextAdjustmentEtb = round2((bill.adjustmentEtb || 0) + signedDelta);

    const patch: Partial<Bill> = {};

    // Reconciling an estimated bill against an actual reading recalculates via stored tariff
    if (dto.type === 'reconciliation' && dto.actualUsageLiters !== undefined) {
      const customer = await this.customers.findOne(bill.customerId).catch(() => null);
      const tariff = await this.tariffService.resolveApplicableTariff(
        customer?.category || 'residential',
        bill.periodEnd,
      );
      const calc = this.tariffService.calculateCharges(tariff, dto.actualUsageLiters);
      const diff = round2(calc.totalAmountEtb - (bill.amountEtb || 0));
      nextAmountEtb = calc.totalAmountEtb;
      nextAdjustmentEtb = diff;
      patch.usageLiters = dto.actualUsageLiters;
      patch.fixedChargeEtb = calc.fixedChargeEtb;
      patch.consumptionChargeEtb = calc.consumptionChargeEtb;
      patch.rate = calc.effectiveRatePer100L;
      patch.tariffSnapshot = calc.snapshot;
      patch.isEstimated = false;
      patch.estimationReason = `Reconciled from estimate: ${dto.reason}`;
      if (dto.actualCurrentReading !== undefined) patch.currentReading = dto.actualCurrentReading;
    }

    patch.adjustmentEtb = nextAdjustmentEtb;
    patch.amountEtb = nextAmountEtb;

    const adj = await this.adjustmentRepo.save(
      this.adjustmentRepo.create({
        billId: bill.id,
        type: dto.type,
        amountEtb: dto.type === 'reconciliation' && dto.actualUsageLiters !== undefined
          ? Math.abs(nextAdjustmentEtb)
          : dto.amountEtb,
        reason: dto.reason.trim(),
        approvedById: adminId,
      }),
    );

    await this.repo.update(bill.id, patch);
    const updatedBill = await this.findOne(bill.id);
    await this.audit?.record({
      actor: `Admin:${adminId}`,
      action: 'BILL_ADJUSTMENT_CREATED',
      category: 'BILLING',
      targetEntity: bill.id,
      details: `Applied ${dto.type} adjustment (${adj.amountEtb} ETB); new amount=${updatedBill.amountEtb} ETB. Reason: ${dto.reason}`,
      status: 'SUCCESS',
    });

    if (bill.customerId) {
      await this.notifications
        .create({
          userId: bill.customerId,
          audience: 'customer',
          type: 'bill_adjusted',
          title: 'Water bill adjusted',
          message: `Your ${bill.billingPeriod || 'water'} bill was adjusted (${dto.type}) to ETB ${updatedBill.amountEtb.toFixed(2)}. Reason: ${dto.reason}`,
          relatedId: bill.id,
        })
        .catch(() => undefined);
    }

    return { adjustment: adj, bill: updatedBill };
  }

  // ── Billing Disputes ───────────────────────────────────────────────────────

  async createDispute(billId: string, customerId: string, reason: string) {
    const bill = await this.findOne(billId);
    if (bill.customerId !== customerId) {
      throw new NotFoundException('Bill not found');
    }
    if (bill.status === 'cancelled') {
      throw new BadRequestException('Cancelled bills cannot be disputed');
    }

    const dispute = await this.disputeRepo.save(
      this.disputeRepo.create({
        billId: bill.id,
        customerId,
        reason: reason.trim(),
        status: 'open',
      }),
    );

    if (bill.status === 'pending' || bill.status === 'overdue') {
      await this.repo.update(bill.id, { status: 'disputed' });
    }

    await this.notifications
      .notifyAdmins({
        type: 'bill_dispute',
        title: `Billing dispute opened (${bill.customerName || customerId})`,
        message: `Bill ${bill.billingPeriod || bill.id}: ${reason}`,
        relatedId: dispute.id,
      })
      .catch(() => undefined);

    return dispute;
  }

  listDisputes(customerId?: string) {
    return this.disputeRepo.find({
      where: customerId ? { customerId } : {},
      order: { createdAt: 'DESC' },
    });
  }

  async resolveDispute(disputeId: string, adminId: string, dto: ResolveBillDisputeDto) {
    const dispute = await this.disputeRepo.findOneBy({ id: disputeId });
    if (!dispute) throw new NotFoundException(`Dispute ${disputeId} not found`);

    const now = new Date();
    await this.disputeRepo.update(disputeId, {
      status: dto.status,
      resolutionNotes: dto.resolutionNotes ?? null,
      resolvedById: adminId,
      resolvedAt: dto.status === 'resolved' || dto.status === 'rejected' ? now : null,
    });

    await this.audit?.record({
      actor: `Admin:${adminId}`,
      action: 'BILL_DISPUTE_UPDATED',
      category: 'BILLING',
      targetEntity: dispute.billId,
      details: `Dispute ${disputeId} set to ${dto.status}`,
      status: 'SUCCESS',
    });

    if (dto.status === 'resolved' && dto.adjustmentType && dto.adjustmentAmountEtb !== undefined) {
      await this.addAdjustment(
        dispute.billId,
        {
          type: dto.adjustmentType,
          amountEtb: dto.adjustmentAmountEtb,
          reason: dto.resolutionNotes || `Dispute resolution (${dispute.id})`,
        },
        adminId,
      );
    }

    const bill = await this.findOne(dispute.billId);
    if (bill.status === 'disputed' && (dto.status === 'resolved' || dto.status === 'rejected')) {
      const duePast = new Date(bill.graceUntil || bill.dueDate).getTime() < Date.now();
      await this.repo.update(bill.id, { status: duePast ? 'overdue' : 'pending' });
    }

    await this.notifications
      .create({
        userId: dispute.customerId,
        audience: 'customer',
        type: 'bill_dispute_resolved',
        title: `Billing dispute ${dto.status}`,
        message: dto.resolutionNotes || `Your billing dispute is now ${dto.status}.`,
        relatedId: dispute.billId,
      })
      .catch(() => undefined);

    return this.disputeRepo.findOneBy({ id: disputeId });
  }

  count() {
    return this.repo.count();
  }

  countByStatus(status: string) {
    return this.repo.countBy({ status: status as any });
  }

  async totalCollected(): Promise<number> {
    const result = await this.repo
      .createQueryBuilder('b')
      .select('SUM(b.amountEtb)', 'total')
      .where('b.status = :status', { status: 'paid' })
      .getRawOne();
    return Math.round(Number(result?.total ?? 0));
  }

  async totalPending(): Promise<number> {
    const result = await this.repo
      .createQueryBuilder('b')
      .select('SUM(b.amountEtb)', 'total')
      .where('b.status != :status', { status: 'paid' })
      .getRawOne();
    return Math.round(Number(result?.total ?? 0));
  }
}
