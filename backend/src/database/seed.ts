/**
 * Database seed script — populates demo data matching dashboard design.
 * Usage: npx ts-node -r tsconfig-paths/register src/database/seed.ts
 */
import 'dotenv/config';
import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as path from 'path';

import { Customer } from '../customers/customer.entity';
import { Device } from '../devices/device.entity';
import { MeterLifecycleEvent } from '../devices/meter-lifecycle-event.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { Bill } from '../billing/bill.entity';
import { Tariff, TariffBlock } from '../billing/tariff.entity';
import { BillAdjustment } from '../billing/bill-adjustment.entity';
import { BillDispute } from '../billing/bill-dispute.entity';
import { Payment } from '../payments/payment.entity';
import { PaymentWebhookEvent } from '../payments/payment-webhook-event.entity';
import { Alert } from '../alerts/alert.entity';
import { AnomalyRule } from '../alerts/anomaly-rule.entity';
import { DEFAULT_ANOMALY_RULES } from '../alerts/anomaly.service';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Technician } from '../technicians/technician.entity';
import { Notification } from '../notifications/notification.entity';
import { NotificationPreference } from '../notifications/notification-preference.entity';
import { NotificationDelivery } from '../notifications/notification-delivery.entity';
import { ValveCommand } from '../devices/valve-command.entity';
import { DeviceCredential } from '../devices/device-credential.entity';
import { WaterQualityThreshold } from '../devices/water-quality-threshold.entity';
import { DEFAULT_WATER_QUALITY_THRESHOLDS } from '../devices/water-quality.service';
import { AuditLog } from '../audit/audit-log.entity';
import { RefreshSession } from '../auth/refresh-session.entity';
import { PasswordResetToken } from '../auth/password-reset-token.entity';
import { WaterSource } from '../distribution/water-source.entity';
import { WaterSourceLog } from '../distribution/water-source-log.entity';
import { Reservoir } from '../distribution/reservoir.entity';
import { ReservoirLevelLog } from '../distribution/reservoir-level-log.entity';
import { Pump } from '../distribution/pump.entity';
import { PumpMaintenanceLog } from '../distribution/pump-maintenance-log.entity';
import { DistributionPipeline } from '../distribution/distribution-pipeline.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { NrwReport } from '../nrw/nrw-report.entity';
import { calculateWaterBalance } from '../nrw/nrw-formula';
import { InventoryItem } from '../inventory/inventory-item.entity';
import { InventoryTransaction } from '../inventory/inventory-transaction.entity';
import { getDatabaseUrl } from '../config/env';

const dbUrl = getDatabaseUrl();
const ENTITIES = [
  Customer,
  Device,
  MeterLifecycleEvent,
  DeviceReading,
  Bill,
  Tariff,
  TariffBlock,
  BillAdjustment,
  BillDispute,
  Payment,
  PaymentWebhookEvent,
  Alert,
  AnomalyRule,
  SupportTicket,
  Technician,
  Notification,
  NotificationPreference,
  NotificationDelivery,
  ValveCommand,
  DeviceCredential,
  WaterQualityThreshold,
  AuditLog,
  RefreshSession,
  PasswordResetToken,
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

const ds = new DataSource(
  dbUrl
    ? {
        type: 'postgres',
        url: dbUrl,
        entities: ENTITIES,
        synchronize: true,
        ssl: { rejectUnauthorized: false },
      }
    : {
        type: 'better-sqlite3',
        database: path.resolve(__dirname, '../../water.sqlite'),
        entities: ENTITIES,
        synchronize: true,
      },
);

async function seed() {
  // The seed wipes the demo tables, so never let it touch a hosted database by accident.
  if (dbUrl && process.env.SEED_CONFIRM !== 'yes') {
    console.error('Refusing to seed a PostgreSQL database. Set SEED_CONFIRM=yes if you are sure.');
    process.exit(1);
  }
  await ds.initialize();
  console.log('🌱 Seeding database...');

  const customerRepo = ds.getRepository(Customer);
  const adminHash = await bcrypt.hash('admin123', 10);
  const customerHash = await bcrypt.hash('customer123', 10);
  const technicianHash = await bcrypt.hash('technician123', 10);

  // Clear existing demo tables to ensure consistent seed matching screenshots
  await ds.query('DELETE FROM support_tickets');
  await ds.query('DELETE FROM payment_webhook_events');
  await ds.query('DELETE FROM payments');
  await ds.query('DELETE FROM bill_disputes');
  await ds.query('DELETE FROM bill_adjustments');
  await ds.query('DELETE FROM bills');
  await ds.query('DELETE FROM tariff_blocks');
  await ds.query('DELETE FROM tariffs');
  await ds.query('DELETE FROM alerts');
  await ds.query('DELETE FROM anomaly_rules');
  await ds.query('DELETE FROM notification_deliveries');
  await ds.query('DELETE FROM notification_preferences');
  await ds.query('DELETE FROM notifications');
  await ds.query('DELETE FROM valve_commands');
  await ds.query('DELETE FROM device_credentials');
  await ds.query('DELETE FROM meter_lifecycle_events');
  await ds.query('DELETE FROM water_quality_thresholds');
  await ds.query('DELETE FROM device_readings');
  await ds.query('DELETE FROM devices');
  await ds.query('DELETE FROM technicians');
  await ds.query('DELETE FROM customers');
  await ds.query('DELETE FROM audit_logs');
  await ds.query('DELETE FROM refresh_sessions');
  await ds.query('DELETE FROM password_reset_tokens');
  await ds.query('DELETE FROM leak_reports').catch(() => undefined);
  await ds.query('DELETE FROM distribution_pipelines').catch(() => undefined);
  await ds.query('DELETE FROM pump_maintenance_logs').catch(() => undefined);
  await ds.query('DELETE FROM pumps').catch(() => undefined);
  await ds.query('DELETE FROM reservoir_level_logs').catch(() => undefined);
  await ds.query('DELETE FROM reservoirs').catch(() => undefined);
  await ds.query('DELETE FROM water_source_logs').catch(() => undefined);
  await ds.query('DELETE FROM water_sources').catch(() => undefined);
  await ds.query('DELETE FROM nrw_reports').catch(() => undefined);
  await ds.query('DELETE FROM inventory_transactions').catch(() => undefined);
  await ds.query('DELETE FROM inventory_items').catch(() => undefined);

  // Seed Admin Accounts
  const admin1 = await customerRepo.save(customerRepo.create({
    name: 'Yo 2',
    firstName: 'Yo',
    lastName: '2',
    email: 'admin2@gmail.com',
    passwordHash: adminHash,
    role: 'admin',
    zone: 'HQ',
    accountStatus: 'active',
  }));

  const admin2 = await customerRepo.save(customerRepo.create({
    name: 'System Admin',
    firstName: 'System',
    lastName: 'Admin',
    email: 'admin@admin.water',
    passwordHash: adminHash,
    role: 'admin',
    zone: 'HQ',
    accountStatus: 'active',
  }));

  // Seed Customers from screenshot (Page 4)
  const c1 = await customerRepo.save(customerRepo.create({
    name: 'Saikim Remiy',
    firstName: 'Saikim',
    lastName: 'Remiy',
    email: 'mikiasylmer7362@gmail.com',
    passwordHash: customerHash,
    meterId: 'ESP32-001',
    zone: 'Zone A',
    accountStatus: 'active',
    address: 'Bole Subcity, House 412',
    dateOfBirth: '1996-04-12',
  }));

  const c2 = await customerRepo.save(customerRepo.create({
    name: 'mike garedew',
    firstName: 'mike',
    lastName: 'garedew',
    email: 'mikegar@gmail.com',
    passwordHash: customerHash,
    meterId: 'ESP32-018',
    zone: 'Zone B',
    accountStatus: 'active',
    address: 'Yeka Subcity, House 109',
    dateOfBirth: '1994-09-21',
  }));

  const c3 = await customerRepo.save(customerRepo.create({
    name: 'MIKIAS ABEGAZ',
    firstName: 'MIKIAS',
    lastName: 'ABEGAZ',
    email: 'customer@gmail.com',
    passwordHash: customerHash,
    meterId: 'ESP32-042',
    zone: 'Zone C',
    accountStatus: 'active',
    address: 'Kirkos Subcity, House 220',
    dateOfBirth: '1998-11-05',
  }));

  const c4 = await customerRepo.save(customerRepo.create({
    name: 'MIKIAS ABEGAZ',
    firstName: 'MIKIAS',
    lastName: 'ABEGAZ',
    email: 'mikiytylqmer17@gmail.com',
    passwordHash: customerHash,
    meterId: 'ESP32-005',
    zone: 'Zone A',
    accountStatus: 'active',
    address: 'Arada Subcity, House 55',
    dateOfBirth: '1995-02-18',
  }));

  // Seed additional customers to make count realistic (17 total customers)
  const additionalCustomers = [
    { name: 'Abel Tesfaye', email: 'abel@customer.com', meterId: 'ESP32-010' },
    { name: 'Liya Bekele', email: 'liya@customer.com', meterId: 'ESP32-011' },
    { name: 'Meron Alemu', email: 'meron@customer.com', meterId: 'ESP32-012' },
    { name: 'Dawit Haile', email: 'dawit@customer.com', meterId: 'ESP32-013' },
    { name: 'Sara Tadesse', email: 'sara@customer.com', meterId: 'ESP32-014' },
    { name: 'Bethlehem Tulu', email: 'beth@customer.com', meterId: 'ESP32-015' },
    { name: 'Yonas Girma', email: 'yonas@customer.com', meterId: 'ESP32-016' },
    { name: 'Selamawit Kebede', email: 'selam@customer.com', meterId: 'ESP32-017' },
    { name: 'Natnael Worku', email: 'nati@customer.com', meterId: 'ESP32-019' },
    { name: 'Eskinder Nega', email: 'eski@customer.com', meterId: 'ESP32-020' },
    { name: 'Kalkidan Assefa', email: 'kal@customer.com', meterId: 'ESP32-021' },
  ];

  for (const c of additionalCustomers) {
    await customerRepo.save(customerRepo.create({
      name: c.name,
      email: c.email,
      passwordHash: customerHash,
      meterId: c.meterId,
      zone: 'Zone A',
      accountStatus: 'active',
    }));
  }
  console.log('✅ Seeded customers (17 accounts)');

  // Seed Technicians matching screenshots (Top Technicians + Technicians list)
  const techRepo = ds.getRepository(Technician);
  const t0 = await techRepo.save(techRepo.create({
    name: 'John Smith',
    firstName: 'John',
    lastName: 'Smith',
    email: 'john.smith@tech.water',
    phone: '+251911112233',
    specialization: 'Leak Detection & Pump Systems',
    status: 'on_duty',
    completedRepairs: 12,
    currentJobCount: 1,
    zone: 'Zone A',
  }));

  const t1 = await techRepo.save(techRepo.create({
    name: 'Sarah Johnson',
    firstName: 'Sarah',
    lastName: 'Johnson',
    email: 'sarah.j@tech.water',
    phone: '+251911223344',
    specialization: 'Water Quality & Filtration',
    status: 'on_duty',
    completedRepairs: 9,
    currentJobCount: 2,
    zone: 'Zone B',
  }));

  const t2 = await techRepo.save(techRepo.create({
    name: 'Michael Chen',
    firstName: 'Michael',
    lastName: 'Chen',
    email: 'm.chen@tech.water',
    phone: '+251911334455',
    specialization: 'Smart Meter Calibration',
    status: 'on_duty',
    completedRepairs: 7,
    currentJobCount: 0,
    zone: 'Zone C',
  }));

  // Technicians from Page 2 screenshot list
  const t3 = await techRepo.save(techRepo.create({
    name: 'MIKIAS ABEGAZ',
    firstName: 'MIKIAS',
    lastName: 'ABEGAZ',
    email: 'm@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 4,
    currentJobCount: 0,
  }));

  const t4 = await techRepo.save(techRepo.create({
    name: 'as df',
    firstName: 'as',
    lastName: 'df',
    email: 'asd@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 3,
    currentJobCount: 0,
  }));

  const t5 = await techRepo.save(techRepo.create({
    name: 'abu mesh',
    firstName: 'abu',
    lastName: 'mesh',
    email: 'abumesh@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 2,
    currentJobCount: 1,
  }));

  const t6 = await techRepo.save(techRepo.create({
    name: 'MIKIAS ABEGAZ',
    firstName: 'MIKIAS',
    lastName: 'ABEGAZ',
    email: 'asdfgh2@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 1,
    currentJobCount: 0,
  }));

  const t7 = await techRepo.save(techRepo.create({
    name: 'MIKIAS ABEGAZ',
    firstName: 'MIKIAS',
    lastName: 'ABEGAZ',
    email: 'a@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 2,
    currentJobCount: 0,
  }));

  const t8 = await techRepo.save(techRepo.create({
    name: 'ma ya',
    firstName: 'ma',
    lastName: 'ya',
    email: 'tech1234@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 5,
    currentJobCount: 1,
  }));

  const t9 = await techRepo.save(techRepo.create({
    name: 'abe kebe',
    firstName: 'abe',
    lastName: 'kebe',
    email: 'abekebe@gmail.com',
    specialization: 'No specialization',
    status: 'on_duty',
    completedRepairs: 3,
    currentJobCount: 0,
  }));

  // Additional technicians to total 13 (as shown in dashboard card)
  const additionalTechs = [
    { name: 'Hana Wolde', email: 'hana@tech.water', completedRepairs: 4 },
    { name: 'Samuel Desta', email: 'samuel@tech.water', completedRepairs: 1 },
    { name: 'Ruth Mamo', email: 'ruth@tech.water', completedRepairs: 2 },
  ];
  for (const t of additionalTechs) {
    await techRepo.save(techRepo.create({
      name: t.name,
      email: t.email,
      specialization: 'No specialization',
      status: 'on_duty',
      completedRepairs: t.completedRepairs,
      currentJobCount: 0,
    }));
  }
  await techRepo.createQueryBuilder()
    .update(Technician)
    .set({ passwordHash: technicianHash, accountStatus: 'active' })
    .execute();
  console.log('✅ Seeded 13 technicians');

  // Seed Devices (with Addis Ababa coordinates for GIS visualization)
  const deviceRepo = ds.getRepository(Device);
  const d0 = await deviceRepo.save(deviceRepo.create({ meterId: 'ESP32-001', customerId: c1.id, zone: 'Zone A', connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 92, latitude: 9.0192, longitude: 38.7525, simNumber: 'SIM-1001', firmwareVersion: 'v2.4.1', lastSeenAt: new Date() }));
  const d1 = await deviceRepo.save(deviceRepo.create({ meterId: 'ESP32-018', customerId: c2.id, zone: 'Zone B', connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 84, latitude: 9.0054, longitude: 38.7636, simNumber: 'SIM-1018', firmwareVersion: 'v2.4.1', lastSeenAt: new Date() }));
  const d2 = await deviceRepo.save(deviceRepo.create({ meterId: 'ESP32-042', customerId: c3.id, zone: 'Zone C', connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 78, latitude: 9.0318, longitude: 38.7469, simNumber: 'SIM-1042', firmwareVersion: 'v2.4.0', lastSeenAt: new Date() }));
  const d3 = await deviceRepo.save(deviceRepo.create({ meterId: 'ESP32-005', customerId: c4.id, zone: 'Zone A', connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 95, latitude: 9.0245, longitude: 38.7591, simNumber: 'SIM-1005', firmwareVersion: 'v2.4.1', lastSeenAt: new Date() }));
  console.log('✅ Seeded devices');

  // Seed Support Tickets matching screenshot (Page 3)
  const ticketRepo = ds.getRepository(SupportTicket);
  await ticketRepo.save([
    ticketRepo.create({
      id: '67f7de29-dc4d-1ecc-7052-d27800000001',
      customerId: c1.id,
      customerName: c1.name,
      technicianId: t0.id,
      technicianName: t0.name,
      type: 'SENSOR',
      issue: 'Sensor reading discrepancy',
      description: 'what',
      priority: 'Medium',
      status: 'pending',
    }),
    ticketRepo.create({
      id: '67f7de29-dc4d-1ecc-7052-d2a100000002',
      customerId: c2.id,
      customerName: c2.name,
      technicianId: t1.id,
      technicianName: t1.name,
      type: 'SENSOR',
      issue: 'Turbidity spike alert',
      description: 'what',
      priority: 'High',
      status: 'resolved',
    }),
    ticketRepo.create({
      id: '67f7e058-dc4d-1ecc-7052-d2bc00000003',
      customerId: c3.id,
      customerName: c3.name,
      technicianId: null,
      technicianName: null,
      type: 'SENSOR',
      issue: 'Flow rate fluctuation',
      description: 'asd',
      priority: 'Low',
      status: 'pending',
    }),
    ticketRepo.create({
      id: '67f7e099-dc4d-1ecc-7052-d2bc00000004',
      customerId: c4.id,
      customerName: c4.name,
      technicianId: t0.id,
      technicianName: t0.name,
      type: 'LEAK',
      issue: 'Pipe leak detected near meter box',
      description: 'Water pressure drop observed',
      priority: 'High',
      status: 'open',
    }),
    ticketRepo.create({
      id: '67f7e112-dc4d-1ecc-7052-d2bc00000005',
      customerId: c1.id,
      customerName: c1.name,
      technicianId: t1.id,
      technicianName: t1.name,
      type: 'VALVE',
      issue: 'Valve remote toggle response delay',
      description: 'Remote command takes 2 mins',
      priority: 'Medium',
      status: 'assigned',
    }),
  ]);
  // Additional tickets to reach total
  for (let i = 6; i <= 12; i++) {
    await ticketRepo.save(ticketRepo.create({
      customerId: c2.id,
      customerName: 'Customer',
      type: 'SENSOR',
      issue: `Regular sensor diagnostic #${i}`,
      description: 'Automated diagnostic check',
      priority: 'Low',
      status: 'resolved',
    }));
  }
  console.log('✅ Seeded 12 support tickets (matching screenshot count)');

  // Seed 7 days of readings (2 per day per meter) so the dashboard charts have data.
  const readingRepo = ds.getRepository(DeviceReading);
  const meters = [
    { meterId: 'ESP32-001', base: 12000, dailyDelta: 2400 },
    { meterId: 'ESP32-018', base: 8500, dailyDelta: 1950 },
    { meterId: 'ESP32-042', base: 14800, dailyDelta: 2850 },
    { meterId: 'ESP32-005', base: 6000, dailyDelta: 2200 },
  ];
  const history: DeviceReading[] = [];
  for (let d = 6; d >= 0; d--) {
    const dayIndex = 6 - d;
    for (const m of meters) {
      const startUsage = m.base + dayIndex * m.dailyDelta;
      for (const [hour, minute, share] of [[8, 30, 0.4], [19, 45, 1]] as const) {
        const at = new Date();
        at.setDate(at.getDate() - d);
        at.setHours(hour, minute, 0, 0);
        if (at > new Date()) continue; // do not seed readings in the future
        history.push(readingRepo.create({
          deviceId: m.meterId,
          meterId: m.meterId,
          flowRateLpm: Number((15 + Math.random() * 6).toFixed(1)),
          totalUsageLiters: Math.round(startUsage + m.dailyDelta * share),
          turbidityNtu: Number((1.6 + Math.random() * 0.8).toFixed(2)),
          valveState: 'OPEN',
          connectivity: 'ONLINE',
          batteryPercent: Math.max(70, 95 - dayIndex),
          timestamp: at,
        }));
      }
    }
  }
  await readingRepo.save(history);
  console.log(`✅ Seeded ${history.length} historical readings`);

  // Sample audit entries
  const auditRepo = ds.getRepository(AuditLog);
  const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000);
  await auditRepo.save([
    auditRepo.create({ actor: 'System Admin (admin@admin.water)', action: 'DEVICE_ACTIVATION', category: 'DEVICE', targetEntity: 'ESP32-001', details: 'Device activated and reporting.', status: 'SUCCESS', createdAt: minutesAgo(12) }),
    auditRepo.create({ actor: 'Yo 2 (admin2@gmail.com)', action: 'TICKET_ASSIGNED', category: 'TICKET', targetEntity: 'Support ticket', details: 'Ticket assigned to a technician.', status: 'SUCCESS', createdAt: minutesAgo(45) }),
    auditRepo.create({ actor: 'System (Safety Watchdog)', action: 'ALARM_TRIGGERED', category: 'DEVICE', targetEntity: 'ESP32-042', details: 'High flow rate threshold exceeded.', status: 'WARNING', createdAt: minutesAgo(90) }),
  ]);

  // Seed Default Tariffs
  const tariffRepo = ds.getRepository(Tariff);
  const blockRepo = ds.getRepository(TariffBlock);
  const resTariff = await tariffRepo.save(
    tariffRepo.create({
      name: 'Residential Block Tariff 2026',
      customerCategory: 'residential',
      fixedMonthlyChargeEtb: 25,
      effectiveFrom: '2026-01-01',
      isActive: true,
      version: 1,
    }),
  );
  await blockRepo.save([
    blockRepo.create({ tariffId: resTariff.id, blockOrder: 1, minLiters: 0, maxLiters: 5000, ratePerUnitEtb: 3.5, unitSizeLiters: 100 }),
    blockRepo.create({ tariffId: resTariff.id, blockOrder: 2, minLiters: 5000, maxLiters: 15000, ratePerUnitEtb: 5, unitSizeLiters: 100 }),
    blockRepo.create({ tariffId: resTariff.id, blockOrder: 3, minLiters: 15000, maxLiters: null, ratePerUnitEtb: 8, unitSizeLiters: 100 }),
  ]);

  const comTariff = await tariffRepo.save(
    tariffRepo.create({
      name: 'Commercial Block Tariff 2026',
      customerCategory: 'commercial',
      fixedMonthlyChargeEtb: 120,
      effectiveFrom: '2026-01-01',
      isActive: true,
      version: 1,
    }),
  );
  await blockRepo.save([
    blockRepo.create({ tariffId: comTariff.id, blockOrder: 1, minLiters: 0, maxLiters: 20000, ratePerUnitEtb: 7, unitSizeLiters: 100 }),
    blockRepo.create({ tariffId: comTariff.id, blockOrder: 2, minLiters: 20000, maxLiters: null, ratePerUnitEtb: 10.5, unitSizeLiters: 100 }),
  ]);

  // Seed Bills & Payments
  const billRepo = ds.getRepository(Bill);
  await billRepo.save([
    billRepo.create({ customerId: c1.id, customerName: c1.name, billingPeriod: '2026-08', usageLiters: 4800, amountEtb: 420, status: 'pending', periodStart: '2026-08-01', periodEnd: '2026-08-31', dueDate: '2026-09-05' }),
    billRepo.create({ customerId: c2.id, customerName: c2.name, billingPeriod: '2026-08', usageLiters: 6200, amountEtb: 544, status: 'paid', periodStart: '2026-08-01', periodEnd: '2026-08-31', dueDate: '2026-09-05' }),
  ]);

  const paymentRepo = ds.getRepository(Payment);
  await paymentRepo.save([
    paymentRepo.create({ customerId: c2.id, customerName: c2.name, amount: 544, method: 'chapa', reference: 'CHP-00291', status: 'verified' }),
  ]);

  // Seed initial notifications across customer, technician, and admin roles
  const notificationRepo = ds.getRepository(Notification);
  await notificationRepo.save([
    notificationRepo.create({
      userId: c1.id,
      audience: 'customer',
      type: 'ticket_assignment',
      title: 'Technician assigned',
      message: `${t1.name} is assigned to your valve ticket.`,
      relatedId: '67f7e112-dc4d-1ecc-7052-d2bc00000005',
      read: false,
    }),
    notificationRepo.create({
      userId: c1.id,
      audience: 'customer',
      type: 'bill_generated',
      title: 'Water bill pending',
      message: 'Your August water bill of ETB 420.00 is ready for payment.',
      read: false,
    }),
    notificationRepo.create({
      userId: t0.id,
      audience: 'technician',
      type: 'ticket_assignment',
      title: 'New ticket assigned',
      message: 'LEAK: Pipe leak detected near meter box (High priority).',
      relatedId: '67f7e099-dc4d-1ecc-7052-d2bc00000004',
      read: false,
    }),
    notificationRepo.create({
      userId: admin1.id,
      audience: 'admin',
      type: 'ticket_created',
      title: 'Unassigned customer ticket',
      message: `${c3.name} has a pending flow rate fluctuation ticket awaiting assignment.`,
      relatedId: '67f7e058-dc4d-1ecc-7052-d2bc00000003',
      read: false,
    }),
    notificationRepo.create({
      userId: admin2.id,
      audience: 'admin',
      type: 'ticket_created',
      title: 'Unassigned customer ticket',
      message: `${c3.name} has a pending flow rate fluctuation ticket awaiting assignment.`,
      relatedId: '67f7e058-dc4d-1ecc-7052-d2bc00000003',
      read: false,
    }),
  ]);

  // Seed default WHO-aligned water quality thresholds
  const thresholdRepo = ds.getRepository(WaterQualityThreshold);
  await thresholdRepo.save(
    DEFAULT_WATER_QUALITY_THRESHOLDS.map((t) => thresholdRepo.create(t)),
  );

  // Seed default configurable leak & consumption anomaly rules
  const anomalyRepo = ds.getRepository(AnomalyRule);
  await anomalyRepo.save(
    DEFAULT_ANOMALY_RULES.map((r) => anomalyRepo.create(r)),
  );

  // Phase 3.1 — Water distribution demo assets (Addis Ababa coords near seeded meters)
  const sourceRepo = ds.getRepository(WaterSource);
  const sourceLogRepo = ds.getRepository(WaterSourceLog);
  const reservoirRepo = ds.getRepository(Reservoir);
  const levelLogRepo = ds.getRepository(ReservoirLevelLog);
  const pumpRepo = ds.getRepository(Pump);
  const pumpMaintRepo = ds.getRepository(PumpMaintenanceLog);
  const pipelineRepo = ds.getRepository(DistributionPipeline);
  const leakRepo = ds.getRepository(LeakReport);

  const sourceA = await sourceRepo.save(
    sourceRepo.create({
      name: 'Legedadi Treatment Plant',
      sourceType: 'treatment_plant',
      operationalZone: 'Zone A',
      latitude: 9.035,
      longitude: 38.79,
      designCapacityLitersPerDay: 120_000_000,
      status: 'operational',
    }),
  );
  const sourceB = await sourceRepo.save(
    sourceRepo.create({
      name: 'Akaki Borehole Cluster',
      sourceType: 'borehole',
      operationalZone: 'Zone B',
      latitude: 8.98,
      longitude: 38.76,
      designCapacityLitersPerDay: 18_000_000,
      status: 'operational',
    }),
  );

  const now = new Date();
  const dayAgo = new Date(now.getTime() - 24 * 3600_000);
  await sourceLogRepo.save([
    sourceLogRepo.create({
      sourceId: sourceA.id,
      volumeSuppliedLiters: 95_000_000,
      periodStart: dayAgo,
      periodEnd: now,
      entryMode: 'manual',
      recordedById: admin1.id,
    }),
    sourceLogRepo.create({
      sourceId: sourceB.id,
      volumeSuppliedLiters: 14_200_000,
      periodStart: dayAgo,
      periodEnd: now,
      entryMode: 'telemetry',
      recordedById: admin1.id,
    }),
  ]);

  const tankNorth = await reservoirRepo.save(
    reservoirRepo.create({
      name: 'Bole Elevated Tank',
      operationalZone: 'Zone A',
      latitude: 9.022,
      longitude: 38.78,
      maxCapacityLiters: 5_000_000,
      currentLevelLiters: 3_650_000,
      lowThresholdPct: 20,
      overflowThresholdPct: 95,
      status: 'operational',
    }),
  );
  const tankSouth = await reservoirRepo.save(
    reservoirRepo.create({
      name: 'Kaliti Ground Reservoir',
      operationalZone: 'Zone B',
      latitude: 8.995,
      longitude: 38.755,
      maxCapacityLiters: 8_000_000,
      currentLevelLiters: 1_200_000,
      lowThresholdPct: 20,
      overflowThresholdPct: 95,
      status: 'low',
    }),
  );
  await levelLogRepo.save([
    levelLogRepo.create({
      reservoirId: tankNorth.id,
      levelLiters: 3_650_000,
      percentFull: 73,
      entryMode: 'manual',
      recordedById: admin1.id,
      recordedAt: now,
    }),
    levelLogRepo.create({
      reservoirId: tankSouth.id,
      levelLiters: 1_200_000,
      percentFull: 15,
      entryMode: 'telemetry',
      recordedById: admin1.id,
      recordedAt: now,
    }),
  ]);

  const pump1 = await pumpRepo.save(
    pumpRepo.create({
      name: 'Bole Booster P-1',
      pumpType: 'booster',
      sourceId: sourceA.id,
      reservoirId: tankNorth.id,
      operationalZone: 'Zone A',
      latitude: 9.02,
      longitude: 38.775,
      status: 'running',
      ratedFlowLpm: 4500,
      powerKw: 75,
      lastTelemetryAt: now,
    }),
  );
  await pumpRepo.save(
    pumpRepo.create({
      name: 'Kaliti Transfer P-2',
      pumpType: 'transfer',
      sourceId: sourceB.id,
      reservoirId: tankSouth.id,
      operationalZone: 'Zone B',
      latitude: 8.992,
      longitude: 38.752,
      status: 'fault',
      ratedFlowLpm: 3200,
      powerKw: 55,
      lastTelemetryAt: dayAgo,
    }),
  );
  await pumpMaintRepo.save(
    pumpMaintRepo.create({
      pumpId: pump1.id,
      maintenanceType: 'routine_service',
      description: 'Quarterly bearing lubrication and seal check',
      costEtb: 8500,
      performedAt: dayAgo,
      recordedById: admin1.id,
    }),
  );

  // Street-corridor distribution mains (Kazanchis -> Piassa -> Bole corridors) + off-road meter laterals
  const pipeMain = await pipelineRepo.save(
    pipelineRepo.create({
      name: 'Kazanchis–Piassa Road Main',
      code: 'PIPE-A-01',
      pipelineTier: 'main',
      operationalZone: 'Zone A',
      material: 'DI',
      diameterMm: 300,
      lengthMeters: 2150,
      routedOnRoad: true,
      pathCoordinates: [
        [9.0220, 38.7610],
        [9.0242, 38.7590],
        [9.0218, 38.7556],
        [9.0195, 38.7524],
        [9.0245, 38.7501],
        [9.0315, 38.7471],
      ],
      status: 'operational',
    }),
  );
  await pipelineRepo.save(
    pipelineRepo.create({
      name: 'Kazanchis–Bole South Street Feeder',
      code: 'PIPE-B-02',
      pipelineTier: 'secondary',
      operationalZone: 'Zone B',
      material: 'HDPE',
      diameterMm: 200,
      lengthMeters: 1850,
      routedOnRoad: true,
      pathCoordinates: [
        [9.0195, 38.7524],
        [9.0155, 38.7558],
        [9.0110, 38.7602],
        [9.0056, 38.7634],
      ],
      status: 'operational',
    }),
  );

  await pipelineRepo.save([
    pipelineRepo.create({
      name: 'Service Connection → ESP32-001',
      code: 'LAT-ESP32-001',
      pipelineTier: 'service_lateral',
      connectedMeterId: d0.meterId,
      connectedDeviceId: d0.id,
      operationalZone: 'Zone A',
      material: 'HDPE',
      diameterMm: 25,
      lengthMeters: 35,
      roadAnchorPoint: [9.0195, 38.7524],
      routedOnRoad: true,
      pathCoordinates: [[9.0195, 38.7524], [9.0192, 38.7525]],
      status: 'operational',
    }),
    pipelineRepo.create({
      name: 'Service Connection → ESP32-018',
      code: 'LAT-ESP32-018',
      pipelineTier: 'service_lateral',
      connectedMeterId: d1.meterId,
      connectedDeviceId: d1.id,
      operationalZone: 'Zone B',
      material: 'HDPE',
      diameterMm: 25,
      lengthMeters: 31,
      roadAnchorPoint: [9.0056, 38.7634],
      routedOnRoad: true,
      pathCoordinates: [[9.0056, 38.7634], [9.0054, 38.7636]],
      status: 'operational',
    }),
    pipelineRepo.create({
      name: 'Service Connection → ESP32-042',
      code: 'LAT-ESP32-042',
      pipelineTier: 'service_lateral',
      connectedMeterId: d2.meterId,
      connectedDeviceId: d2.id,
      operationalZone: 'Zone C',
      material: 'HDPE',
      diameterMm: 25,
      lengthMeters: 40,
      roadAnchorPoint: [9.0315, 38.7471],
      routedOnRoad: true,
      pathCoordinates: [[9.0315, 38.7471], [9.0318, 38.7469]],
      status: 'operational',
    }),
    pipelineRepo.create({
      name: 'Service Connection → ESP32-005',
      code: 'LAT-ESP32-005',
      pipelineTier: 'service_lateral',
      connectedMeterId: d3.meterId,
      connectedDeviceId: d3.id,
      operationalZone: 'Zone A',
      material: 'HDPE',
      diameterMm: 25,
      lengthMeters: 35,
      roadAnchorPoint: [9.0242, 38.7590],
      routedOnRoad: true,
      pathCoordinates: [[9.0242, 38.7590], [9.0245, 38.7591]],
      status: 'operational',
    }),
  ]);

  await leakRepo.save(
    leakRepo.create({
      pipelineId: pipeMain.id,
      operationalZone: 'Zone A',
      latitude: 9.024,
      longitude: 38.782,
      severity: 'high',
      estimatedLossLitersPerHour: 1800,
      status: 'reported',
      description: 'Visible surface wetness near Bole trunk tee',
      reportedAt: now,
      reportedById: admin1.id,
    }),
  );

  // Phase 3.2 — sample NRW snapshots (utility + zone) for trend/hotspot UI
  const nrwRepo = ds.getRepository(NrwReport);
  const periodKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const prevKey = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;

  const snapUtility = calculateWaterBalance({
    systemInputLiters: 109_200_000,
    billedAuthorizedLiters: 78_500_000,
    unbilledAuthorizedLiters: 2_000_000,
    physicalLossesEstimateLiters: 12_000_000,
  });
  const snapPrev = calculateWaterBalance({
    systemInputLiters: 105_000_000,
    billedAuthorizedLiters: 76_000_000,
    unbilledAuthorizedLiters: 1_800_000,
    physicalLossesEstimateLiters: 11_000_000,
  });
  const snapZoneA = calculateWaterBalance({
    systemInputLiters: 95_000_000,
    billedAuthorizedLiters: 62_000_000,
    unbilledAuthorizedLiters: 1_200_000,
    physicalLossesEstimateLiters: 9_500_000,
  });
  const snapZoneB = calculateWaterBalance({
    systemInputLiters: 14_200_000,
    billedAuthorizedLiters: 9_800_000,
    unbilledAuthorizedLiters: 400_000,
    physicalLossesEstimateLiters: 2_100_000,
  });

  await nrwRepo.save([
    nrwRepo.create({
      periodType: 'monthly',
      periodKey: prevKey,
      operationalZone: null,
      ...snapPrev,
      calculatedAt: prev,
      notes: 'Seeded prior month utility snapshot',
      calculatedById: admin1.id,
    }),
    nrwRepo.create({
      periodType: 'monthly',
      periodKey,
      operationalZone: null,
      ...snapUtility,
      calculatedAt: now,
      notes: 'Seeded current month utility snapshot',
      calculatedById: admin1.id,
    }),
    nrwRepo.create({
      periodType: 'monthly',
      periodKey,
      operationalZone: 'Zone A',
      ...snapZoneA,
      calculatedAt: now,
      calculatedById: admin1.id,
    }),
    nrwRepo.create({
      periodType: 'monthly',
      periodKey,
      operationalZone: 'Zone B',
      ...snapZoneB,
      calculatedAt: now,
      calculatedById: admin1.id,
    }),
  ]);

  // Phase 3.3 — spare parts catalog
  const invRepo = ds.getRepository(InventoryItem);
  const invTxRepo = ds.getRepository(InventoryTransaction);
  const seal = await invRepo.save(
    invRepo.create({
      sku: 'SEAL-MECH-40',
      name: 'Mechanical Seal 40mm',
      category: 'seal',
      unit: 'ea',
      quantityOnHand: 4,
      reorderThreshold: 6,
      unitCostEtb: 1850,
      locationBin: 'B-12',
    }),
  );
  const valve = await invRepo.save(
    invRepo.create({
      sku: 'VALVE-GATE-20',
      name: 'Gate Valve 20mm',
      category: 'valve',
      unit: 'ea',
      quantityOnHand: 24,
      reorderThreshold: 10,
      unitCostEtb: 420,
      locationBin: 'A-03',
    }),
  );
  const meter = await invRepo.save(
    invRepo.create({
      sku: 'METER-ULTR-DN20',
      name: 'Ultrasonic Meter DN20',
      category: 'meter',
      unit: 'ea',
      quantityOnHand: 12,
      reorderThreshold: 8,
      unitCostEtb: 9800,
      locationBin: 'C-01',
    }),
  );
  await invTxRepo.save([
    invTxRepo.create({
      itemId: seal.id,
      transactionType: 'restock',
      quantityDelta: 4,
      quantityAfter: 4,
      performedById: admin1.id,
      notes: 'Initial seed stock',
    }),
    invTxRepo.create({
      itemId: valve.id,
      transactionType: 'restock',
      quantityDelta: 24,
      quantityAfter: 24,
      performedById: admin1.id,
      notes: 'Initial seed stock',
    }),
    invTxRepo.create({
      itemId: meter.id,
      transactionType: 'restock',
      quantityDelta: 12,
      quantityAfter: 12,
      performedById: admin1.id,
      notes: 'Initial seed stock',
    }),
  ]);

  await ds.destroy();
  console.log('\n🎉 Seed complete! Demo credentials:');
  console.log('  Admin (from screenshots): admin2@gmail.com / admin123');
  console.log('  Admin (system):           admin@admin.water / admin123');
  console.log('  Customer:                 mikiasylmer7362@gmail.com / customer123');
}

seed().catch(err => { console.error(err); process.exit(1); });

