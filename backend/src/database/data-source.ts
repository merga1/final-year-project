import 'dotenv/config';
import 'reflect-metadata';
import * as path from 'path';
import { DataSource, DataSourceOptions } from 'typeorm';

import { Customer } from '../customers/customer.entity';
import { Technician } from '../technicians/technician.entity';
import { Device } from '../devices/device.entity';
import { MeterLifecycleEvent } from '../devices/meter-lifecycle-event.entity';
import { ValveCommand } from '../devices/valve-command.entity';
import { DeviceCredential } from '../devices/device-credential.entity';
import { WaterQualityThreshold } from '../devices/water-quality-threshold.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { Alert } from '../alerts/alert.entity';
import { AnomalyRule } from '../alerts/anomaly-rule.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Bill } from '../billing/bill.entity';
import { Tariff, TariffBlock } from '../billing/tariff.entity';
import { BillAdjustment } from '../billing/bill-adjustment.entity';
import { BillDispute } from '../billing/bill-dispute.entity';
import { Payment } from '../payments/payment.entity';
import { PaymentWebhookEvent } from '../payments/payment-webhook-event.entity';
import { Notification } from '../notifications/notification.entity';
import { NotificationPreference } from '../notifications/notification-preference.entity';
import { NotificationDelivery } from '../notifications/notification-delivery.entity';
import { AuditLog } from '../audit/audit-log.entity';
import { RefreshSession } from '../auth/refresh-session.entity';
import { PasswordResetToken } from '../auth/password-reset-token.entity';
import { IdempotencyKey } from '../common/idempotency-key.entity';
import { WaterSource } from '../distribution/water-source.entity';
import { WaterSourceLog } from '../distribution/water-source-log.entity';
import { Reservoir } from '../distribution/reservoir.entity';
import { ReservoirLevelLog } from '../distribution/reservoir-level-log.entity';
import { Pump } from '../distribution/pump.entity';
import { PumpMaintenanceLog } from '../distribution/pump-maintenance-log.entity';
import { DistributionPipeline } from '../distribution/distribution-pipeline.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { NrwReport } from '../nrw/nrw-report.entity';
import { InventoryItem } from '../inventory/inventory-item.entity';
import { InventoryTransaction } from '../inventory/inventory-transaction.entity';

export const CORE_ENTITIES = [
  Customer,
  Technician,
  Device,
  MeterLifecycleEvent,
  ValveCommand,
  DeviceCredential,
  WaterQualityThreshold,
  DeviceReading,
  Alert,
  AnomalyRule,
  SupportTicket,
  Bill,
  Tariff,
  TariffBlock,
  BillAdjustment,
  BillDispute,
  Payment,
  PaymentWebhookEvent,
  Notification,
  NotificationPreference,
  NotificationDelivery,
  AuditLog,
  RefreshSession,
  PasswordResetToken,
  IdempotencyKey,
  WaterSource,
  WaterSourceLog,
  Reservoir,
  ReservoirLevelLog,
  Pump,
  PumpMaintenanceLog,
  DistributionPipeline,
  LeakReport,
  NrwReport,
  InventoryItem,
  InventoryTransaction,
];

function clean(value?: string) {
  return value?.replace(/^\uFEFF/, '').trim() || undefined;
}

export function pgSslOption() {
  switch ((process.env.DB_SSL || 'require').toLowerCase()) {
    case 'disable':
      return false;
    case 'verify':
      return { rejectUnauthorized: true };
    default:
      return { rejectUnauthorized: false };
  }
}

export function buildDataSourceOptions(): DataSourceOptions {
  const dbUrl = clean(process.env.DATABASE_URL) ?? clean(process.env.POSTGRES_URL);
  const migrations = [
    path.join(__dirname, __filename.endsWith('.js') ? 'migrations/*.js' : 'migrations/*.ts'),
  ];

  if (dbUrl) {
    return {
      type: 'postgres',
      url: dbUrl,
      entities: CORE_ENTITIES,
      migrations,
      synchronize: false,
      ssl: pgSslOption(),
      logging: false,
    };
  }

  return {
    type: 'better-sqlite3',
    database: clean(process.env.DB_PATH) || './water.sqlite',
    entities: CORE_ENTITIES,
    migrations,
    synchronize: false,
    logging: false,
  };
}

/** Single DataSource export required by TypeORM CLI (`migration:show` / `migration:run`). */
const AppDataSource = new DataSource(buildDataSourceOptions());
export default AppDataSource;
