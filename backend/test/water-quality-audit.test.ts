process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';

import 'reflect-metadata';
import { describe, it, before, after, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';

import { configureApp } from '../src/app.config';
import { WaterQualityController } from '../src/devices/water-quality.controller';
import { WaterQualityService } from '../src/devices/water-quality.service';
import { WaterQualityThreshold } from '../src/devices/water-quality-threshold.entity';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { Alert } from '../src/alerts/alert.entity';
import { AlertsService } from '../src/alerts/alerts.service';
import { AuditLog } from '../src/audit/audit-log.entity';
import { AuditService } from '../src/audit/audit.service';
import { AuditController } from '../src/audit/audit.controller';
import { AppService } from '../src/app.service';
import { ReadingsService } from '../src/readings/readings.service';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { BillingService } from '../src/billing/billing.service';
import { PaymentsService } from '../src/payments/payments.service';
import { SupportTicketsService } from '../src/support-tickets/support-tickets.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { WaterQualityThresholdsAndAudit1710000006000 } from '../src/database/migrations/1710000006000-WaterQualityThresholdsAndAudit';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 6 Water Quality Thresholds & Automatic Audit Logging Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let waterQualityService: WaterQualityService;
  let devicesService: DevicesService;
  let alertsService: AlertsService;
  let appService: AppService;
  let auditService: AuditService;

  const thresholdRepo = new InMemoryRepository<WaterQualityThreshold>({
    defaults: { isEnabled: true },
  });
  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 90, zone: 'Zone A', isSimulated: false },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: { status: 'pending', executionTarget: 'HARDWARE', retryCount: 0, maxRetries: 3 },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const alertRepo = new InMemoryRepository<Alert>({ defaults: { acknowledged: false, severity: 'warning' } });
  const auditRepo = new InMemoryRepository<AuditLog>({ defaults: { status: 'SUCCESS' } });

  const adminId = 'admin-uuid-1';
  const customerId = 'cust-wq-1';
  let latestReading: any = null;
  let adminToken: string;

  before(async () => {
    const customersStub = {
      findOne: async (id: string) => {
        if (id === adminId) {
          return { id: adminId, name: 'Admin WQ', email: 'admin@test.local', role: 'admin', accountStatus: 'active' };
        }
        return {
          id: customerId,
          name: 'Customer WQ',
          email: 'cust@test.local',
          role: 'customer',
          accountStatus: 'active',
          meterId: 'M-WQ-1',
          zone: 'Zone A',
        };
      },
      update: async () => undefined,
      count: async () => 1,
      countByStatus: async () => 1,
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [WaterQualityController, AuditController],
      providers: [
        WaterQualityService,
        DevicesService,
        AlertsService,
        AuditService,
        AppService,
        JwtStrategy,
        { provide: getRepositoryToken(WaterQualityThreshold), useValue: thresholdRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(AuditLog), useValue: auditRepo },
        {
          provide: ReadingsService,
          useValue: {
            create: async (r: any) => {
              latestReading = { id: 'r-1', timestamp: new Date(), ...r };
              return latestReading;
            },
            findLatestByMeterId: async () => latestReading,
            usageSince: async () => 120,
          },
        },
        { provide: CustomersService, useValue: customersStub },
        { provide: TechniciansService, useValue: { findOne: async () => null, count: async () => 0, findTop: async () => [] } },
        { provide: BillingService, useValue: { findByCustomer: async () => [], countByStatus: async () => 0, totalCollected: async () => 0, totalPending: async () => 0 } },
        { provide: PaymentsService, useValue: { countByStatus: async () => 0 } },
        { provide: SupportTicketsService, useValue: { count: async () => 0, countOpen: async () => 0, findRecent: async () => [] } },
        { provide: NotificationsService, useValue: { create: async () => ({}), notifyAdmins: async () => [] } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    waterQualityService = moduleRef.get(WaterQualityService);
    devicesService = moduleRef.get(DevicesService);
    alertsService = moduleRef.get(AlertsService);
    appService = moduleRef.get(AppService);
    auditService = moduleRef.get(AuditService);

    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local' });
  });

  beforeEach(async () => {
    thresholdRepo.clear();
    deviceRepo.clear();
    commandRepo.clear();
    credentialRepo.clear();
    alertRepo.clear();
    auditRepo.clear();
    latestReading = null;

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-wq-1',
        meterId: 'M-WQ-1',
        customerId,
        zone: 'Zone A',
        connectivity: 'ONLINE',
        valveState: 'OPEN',
        batteryPercent: 92,
      }),
    );
  });

  after(async () => {
    if (app) await app.close();
  });

  it('never certifies "Safe" from turbidity alone and supports full multi-parameter thresholds without overlap', async () => {
    // 1. Turbidity-only reading <= 1.0 NTU -> must indicate incomplete panel rather than claiming Safe!
    await devicesService.ingestReading({
      meterId: 'M-WQ-1',
      flowRateLpm: 8,
      totalUsageLiters: 1000,
      turbidityNtu: 0.7,
      valveState: 'OPEN',
      batteryPercent: 92,
    });

    const partialHome = await appService.getMobileHome(customerId, 'M-WQ-1');
    assert.notEqual(partialHome.waterQualityStatus, 'Safe');
    assert.equal(partialHome.waterQualityStatus, 'Normal (Turbidity Only — Incomplete Panel)');
    assert.equal(await alertRepo.count(), 0);

    // 2. Full panel (turbidity + pH + conductivity + chlorine) within bounds -> "Within Monitored Limits"
    await devicesService.ingestReading({
      meterId: 'M-WQ-1',
      flowRateLpm: 8,
      totalUsageLiters: 1010,
      turbidityNtu: 0.8,
      ph: 7.2,
      conductivityUsCm: 420,
      residualChlorineMgL: 0.6,
      temperatureC: 21,
      valveState: 'OPEN',
      batteryPercent: 92,
    });

    const fullHome = await appService.getMobileHome(customerId, 'M-WQ-1');
    assert.equal(fullHome.waterQualityStatus, 'Within Monitored Limits');

    // 3. Warning level (turbidity 2.5 NTU between warningMax 1.0 and criticalMax 5.0) -> consistent Warning across alert & home
    await devicesService.ingestReading({
      meterId: 'M-WQ-1',
      flowRateLpm: 8,
      totalUsageLiters: 1020,
      turbidityNtu: 2.5,
      valveState: 'OPEN',
      batteryPercent: 92,
    });
    const warnAlert = (await alertsService.findAll())[0];
    assert.equal(warnAlert.type, 'WATER_QUALITY');
    assert.equal(warnAlert.severity, 'warning');
    assert.equal((await appService.getMobileHome(customerId, 'M-WQ-1')).waterQualityStatus, 'Warning');

    // 4. Rejects overlapping admin threshold bounds
    const badThreshold = await invokeApp(app, '/api/admin/water-quality/thresholds/turbidityNtu', {
      method: 'PUT',
      token: adminToken,
      body: { warningMax: 10, criticalMax: 5 }, // invalid: warningMax > criticalMax!
    });
    assert.equal(badThreshold.status, 400);

    // Valid threshold update succeeds and auto-logs an audit entry
    const goodThreshold = await invokeApp(app, '/api/admin/water-quality/thresholds/ph', {
      method: 'PUT',
      token: adminToken,
      body: { criticalMin: 5.8, warningMin: 6.4, warningMax: 8.4, criticalMax: 9.2 },
    });
    assert.equal(goodThreshold.status, 200);

    const pHEval = await waterQualityService.evaluateReading({
      turbidityNtu: 0.5,
      ph: 5.5, // breaches criticalMin 5.8
    });
    assert.equal(pHEval.status, 'Critical Alert');
    assert.equal(pHEval.severity, 'critical');
  });

  it('automatically records immutable audit logs for sensitive operations and runs migration 006', async () => {
    // Queue valve command, register device, acknowledge alert, update threshold
    await devicesService.create({ meterId: 'M-WQ-2', zone: 'Zone B' });
    await devicesService.provisionOrRotateCredential('M-WQ-2', false);
    const { command } = await devicesService.setValve(customerId, 'M-WQ-1', 'CLOSED', 'customer');
    await devicesService.acknowledgeCommand('M-WQ-1', command.id, {
      status: 'acknowledged',
      actualValveState: 'CLOSED',
      executionMode: 'HARDWARE',
    });

    const alert = await alertsService.create({
      deviceId: 'M-WQ-1',
      meterId: 'M-WQ-1',
      type: 'WATER_QUALITY',
      message: 'Test alert',
      severity: 'critical',
    });
    await alertsService.acknowledge(alert.id, 'Admin WQ');

    const logs = await auditService.findAll(50);
    const actions = new Set(logs.map((l) => l.action));
    assert.ok(actions.has('DEVICE_REGISTERED'));
    assert.ok(actions.has('DEVICE_CREDENTIAL_ROTATED'));
    assert.ok(actions.has('VALVE_COMMAND_QUEUED'));
    assert.ok(actions.has('VALVE_COMMAND_ACKNOWLEDGED'));
    assert.ok(actions.has('ALERT_ACKNOWLEDGED'));

    // Migration 006 cross-driver verification
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const m6 = new WaterQualityThresholdsAndAudit1710000006000();
      const created: string[] = [];
      const mockQr: any = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => name !== 'water_quality_thresholds',
        hasColumn: async () => false,
        createTable: async (t: any) => created.push(t.name),
        dropTable: async () => undefined,
        addColumn: async () => undefined,
      };
      await m6.up(mockQr);
      assert.deepEqual(created, ['water_quality_thresholds']);
    }
  });
});
