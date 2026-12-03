import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { BillingService } from './billing.service';
import { isServerless } from '../config/env';

const DAILY_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * Lightweight background billing scheduler for long-running deployments.
 * Serverless deployments trigger the same idempotent methods via `/api/admin/billing/run-monthly`.
 */
@Injectable()
export class BillingSchedulerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(BillingSchedulerService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly billingService: BillingService) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.BILLING_SCHEDULER_ENABLED === 'false' ||
      isServerless()
    ) {
      return;
    }

    this.timer = setInterval(() => {
      this.runScheduledCycle().catch((err) => {
        this.logger.warn(`Scheduled billing check failed: ${err?.message}`);
      });
    }, DAILY_INTERVAL_MS);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async runScheduledCycle(now = new Date()) {
    const cutoffDay = Number(process.env.BILLING_CUTOFF_DAY) || 1;
    const overdueCount = await this.billingService.markOverdueBills(now);
    let monthlySummary: any = null;

    if (now.getUTCDate() >= cutoffDay) {
      monthlySummary = await this.billingService.runMonthlyBilling();
    }

    return { overdueCount, monthlySummary };
  }
}
