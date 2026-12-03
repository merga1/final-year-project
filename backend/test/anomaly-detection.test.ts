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
import { AlertsController } from '../src/alerts/alerts.controller';
import { AlertsService } from '../src/alerts/alerts.service';
import { Alert } from '../src/alerts/alert.entity';
import { AnomalyController } from '../src/alerts/anomaly.controller';
import { AnomalyService } from '../src/alerts/anomaly.service';
import { AnomalyRule } from '../src/alerts/anomaly-rule.entity';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { ReadingsService } from '../src/readings/readings.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { Customer } from '../src/customers/customer.entity';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AuditLog } from '../src/audit/audit-log.entity';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { AnomalyRulesAndAlertEnrichment1710000008000 } from '../src/database/migrations/1710000008000-AnomalyRulesAndAlertEnrichment';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 2 Task 2.2 Configurable Anomaly & Leak Detection Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let devicesService: DevicesService;
  let alertsService: AlertsService;

  const alertRepo = new InMemoryRepository<Alert>({
    defaults: { acknowledged: false, severity: 'warning' },
  });
  const ruleRepo = new InMemoryRepository<AnomalyRule>({
    defaults: { isEnabled: true, severity: 'warning' },
  });
  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 95, zone: 'Zone A', isSimulated: false },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: { status: 'pending', executionTarget: 'HARDWARE', retryCount: 0, maxRetries: 3 },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.4, valveState: 'OPEN', connectivity: 'ONLINE', batteryPercent: 95, isSuspicious: false },
  });
  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential' },
    hiddenFields: ['passwordHash'],
  });
  const ticketRepo = new InMemoryRepository<SupportTicket>({
    defaults: { status: 'pending', priority: 'Medium' },
  });
  const auditRepo = new InMemoryRepository<AuditLog>({ defaults: { status: 'SUCCESS' } });

  const sentNotifications: Array<{ audience?: string; userId?: string; title?: string; message?: string }> = [];
  let adminToken: string;
  let customerToken: string;

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [AlertsController, AnomalyController],
      providers: [
        AlertsService,
        AnomalyService,
        DevicesService,
        ReadingsService,
        AuditService,
        JwtStrategy,
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(AnomalyRule), useValue: ruleRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: getRepositoryToken(AuditLog), useValue: auditRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-anom'
                ? { id: 'admin-anom', name: 'Ops Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-anom-1', name: 'Mekdes G', email: 'cust@test.local', role: 'customer', accountStatus: 'active', meterId: 'M-ANOM-1' },
          },
        },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        {
          provide: NotificationsService,
          useValue: {
            create: async (n: any) => {
              sentNotifications.push({ audience: n.audience, userId: n.userId, title: n.title, message: n.message });
              return n;
            },
            notifyAdmins: async (n: any) => {
              sentNotifications.push({ audience: 'admin', title: n.title, message: n.message });
              return [n];
            },
          },
        },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    devicesService = moduleRef.get(DevicesService);
    alertsService = moduleRef.get(AlertsService);

    adminToken = jwtService.sign({ sub: 'admin-anom', role: 'admin', email: 'admin@test.local', name: 'Ops Admin' });
    customerToken = jwtService.sign({ sub: 'cust-anom-1', role: 'customer', email: 'cust@test.local', name: 'Mekdes G', meterId: 'M-ANOM-1' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    alertRepo.clear();
    ruleRepo.clear();
    deviceRepo.clear();
    readingRepo.clear();
    customerRepo.clear();
    ticketRepo.clear();
    auditRepo.clear();
    sentNotifications.length = 0;

    await customerRepo.save(
      customerRepo.create({
        id: 'cust-anom-1',
        name: 'Mekdes G',
        email: 'cust@test.local',
        address: 'Bole Road 12',
        meterId: 'M-ANOM-1',
        category: 'residential',
      }),
    );

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-anom-1',
        meterId: 'M-ANOM-1',
        customerId: 'cust-anom-1',
        zone: 'Zone A',
        connectivity: 'ONLINE',
        valveState: 'OPEN',
        batteryPercent: 95,
      }),
    );
  });

  it('supports admin CRUD for configurable anomaly rules and blocks unauthorized roles', async () => {
    const unauth = await invokeApp(app, '/api/admin/anomaly-rules', { method: 'GET' });
    assert.equal(unauth.status, 401);

    const cust = await invokeApp(app, '/api/admin/anomaly-rules', { method: 'GET', token: customerToken });
    assert.equal(cust.status, 403);

    const listRes = await invokeApp(app, '/api/admin/anomaly-rules', { method: 'GET', token: adminToken });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.some((r: any) => r.code === 'DAILY_SPIKE'));
    assert.ok(listRes.json.some((r: any) => r.code === 'INACTIVE_HOURS_FLOW'));
    assert.ok(listRes.json.some((r: any) => r.code === 'NIGHT_MINIMUM_FLOW'));

    const putRes = await invokeApp(app, '/api/admin/anomaly-rules/DAILY_SPIKE', {
      method: 'PUT',
      token: adminToken,
      body: { config: { multiplier: 1.8, minActiveDays: 2, minExcessLiters: 100 }, severity: 'critical' },
    });
    assert.equal(putRes.status, 200);
    assert.equal(putRes.json.severity, 'critical');
    assert.equal(putRes.json.config.multiplier, 1.8);

    const delRes = await invokeApp(app, '/api/admin/anomaly-rules/DAILY_SPIKE', {
      method: 'DELETE',
      token: adminToken,
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.deleted, true);
  });

  it('detects rolling baseline spikes tolerant of offline gaps, inactive-hour flow, continuous flow, surges, and suspicious backward jumps', async () => {
    const baseDay = new Date('2026-10-10T10:00:00Z').getTime();
    // Day 1 (active: 100L), Day 2 & 3 missing/offline, Day 4 (active: 100L) => active avg = 100L
    await readingRepo.save([
      readingRepo.create({ deviceId: 'dev-anom-1', meterId: 'M-ANOM-1', flowRateLpm: 1, totalUsageLiters: 1000, timestamp: new Date(baseDay) }),
      readingRepo.create({ deviceId: 'dev-anom-1', meterId: 'M-ANOM-1', flowRateLpm: 1, totalUsageLiters: 1100, timestamp: new Date(baseDay + 3600_000) }),
      readingRepo.create({ deviceId: 'dev-anom-1', meterId: 'M-ANOM-1', flowRateLpm: 1, totalUsageLiters: 1100, timestamp: new Date(baseDay + 3 * 86400_000) }),
      readingRepo.create({ deviceId: 'dev-anom-1', meterId: 'M-ANOM-1', flowRateLpm: 1, totalUsageLiters: 1200, timestamp: new Date(baseDay + 3 * 86400_000 + 3600_000) }),
    ]);

    // Today has 350L usage (exceeds 2x 100L baseline)
    const spikeDayStart = new Date('2026-10-15T08:00:00Z');
    await readingRepo.save(
      readingRepo.create({ deviceId: 'dev-anom-1', meterId: 'M-ANOM-1', flowRateLpm: 2, totalUsageLiters: 1200, timestamp: spikeDayStart }),
    );
    await devicesService.ingestReading({
      meterId: 'M-ANOM-1',
      flowRateLpm: 8,
      totalUsageLiters: 1550,
      turbidityNtu: 0.5,
      valveState: 'OPEN',
      batteryPercent: 95,
      deviceTimestamp: '2026-10-15T11:30:00Z',
    });

    let allAlerts = await alertsService.findAll();
    const spikeAlert = allAlerts.find((a) => a.ruleCode === 'DAILY_SPIKE');
    assert.ok(spikeAlert);
    assert.match(spikeAlert.message, /Possible Leak Detected/);
    assert.equal(spikeAlert.customerId, 'cust-anom-1');
    assert.ok(sentNotifications.some((n) => n.audience === 'customer' && n.title === 'Possible Leak Detected'));

    // Continuous inactive-hours flow (01:00 and 02:00 UTC with flow >= 1.2 L/min) + continuous flow over 180 min
    await alertsService.acknowledge(spikeAlert.id, 'Admin Test');
    await devicesService.ingestReading({
      meterId: 'M-ANOM-1',
      flowRateLpm: 2.5,
      totalUsageLiters: 1580,
      turbidityNtu: 0.4,
      valveState: 'OPEN',
      batteryPercent: 94,
      deviceTimestamp: '2026-10-16T01:00:00Z',
    });
    await devicesService.ingestReading({
      meterId: 'M-ANOM-1',
      flowRateLpm: 2.8,
      totalUsageLiters: 1620,
      turbidityNtu: 0.4,
      valveState: 'OPEN',
      batteryPercent: 94,
      deviceTimestamp: '2026-10-16T02:30:00Z',
    });
    await devicesService.ingestReading({
      meterId: 'M-ANOM-1',
      flowRateLpm: 35,
      totalUsageLiters: 1760,
      turbidityNtu: 0.4,
      valveState: 'OPEN',
      batteryPercent: 94,
      deviceTimestamp: '2026-10-16T04:15:00Z',
    });

    allAlerts = await alertsService.findAll();
    assert.ok(allAlerts.some((a) => a.ruleCode === 'INACTIVE_HOURS_FLOW' && /Possible Leak Detected/.test(a.message)));
    assert.ok(allAlerts.some((a) => a.ruleCode === 'NIGHT_MINIMUM_FLOW'));
    assert.ok(allAlerts.some((a) => a.ruleCode === 'CONTINUOUS_FLOW_DURATION'));
    assert.ok(allAlerts.some((a) => a.ruleCode === 'SUDDEN_SURGE'));

    // Suspicious backwards counter jump
    const suspicious = await devicesService.ingestReading({
      meterId: 'M-ANOM-1',
      flowRateLpm: 0,
      totalUsageLiters: 900,
      turbidityNtu: 0.4,
      valveState: 'OPEN',
      batteryPercent: 93,
      deviceTimestamp: '2026-10-16T05:00:00Z',
    });
    assert.equal(suspicious.isSuspicious, true);
    assert.ok(Array.isArray(suspicious.anomalyFlags) && suspicious.anomalyFlags.includes('SUSPICIOUS_READING'));

    // Customer sees alerts via /api/mobile/alerts
    const mobileRes = await invokeApp(app, '/api/mobile/alerts', { method: 'GET', token: customerToken });
    assert.equal(mobileRes.status, 200);
    assert.ok(mobileRes.json.length >= 3);
  });

  it('escalates alerts to support tickets cleanly and executes migration 008 across PostgreSQL & SQLite', async () => {
    const alert = await alertRepo.save(
      alertRepo.create({
        id: 'al-esc-1',
        deviceId: 'dev-anom-1',
        meterId: 'M-ANOM-1',
        customerId: 'cust-anom-1',
        type: 'POSSIBLE_LEAK',
        category: 'possible_leak',
        ruleCode: 'CONTINUOUS_FLOW_DURATION',
        message: 'Possible Leak Detected on M-ANOM-1',
        detectionReason: 'Continuous flow > 180 min',
        severity: 'critical',
      }),
    );

    const escRes = await invokeApp(app, `/api/admin/alerts/${alert.id}/escalate`, {
      method: 'POST',
      token: adminToken,
      body: { notes: 'Dispatch inspection team' },
    });
    assert.equal(escRes.status, 201);
    assert.equal(escRes.json.alreadyEscalated, false);
    assert.equal(escRes.json.ticket.customerId, 'cust-anom-1');
    assert.equal(escRes.json.ticket.deviceId, 'M-ANOM-1');
    assert.equal(escRes.json.ticket.type, 'LEAK');
    assert.equal(escRes.json.alert.acknowledged, true);
    assert.equal(escRes.json.alert.escalatedTicketId, escRes.json.ticket.id);

    // Repeating escalation is idempotent and returns the same ticket
    const escAgain = await invokeApp(app, `/api/admin/alerts/${alert.id}/escalate`, {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    assert.equal(escAgain.json.alreadyEscalated, true);
    assert.equal(escAgain.json.ticket.id, escRes.json.ticket.id);
    assert.ok((await auditRepo.find()).some((l) => l.action === 'ALERT_ESCALATED'));

    const mig = new AnomalyRulesAndAlertEnrichment1710000008000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const createdTables: string[] = [];
      const addedCols: string[] = [];
      await mig.up({
        connection: { options: { type: dbType } },
        hasTable: async (t: string) => t !== 'anomaly_rules',
        getTable: async () => ({ indices: [] }),
        hasColumn: async () => false,
        createTable: async (tbl: any) => {
          createdTables.push(tbl.name);
        },
        createIndex: async () => undefined,
        addColumn: async (tbl: string, col: any) => {
          addedCols.push(`${tbl}.${col.name}`);
        },
      } as any);
      assert.deepEqual(createdTables, ['anomaly_rules']);
      assert.ok(addedCols.includes('alerts.detectionReason'));
      assert.ok(addedCols.includes('device_readings.isSuspicious'));
    }
  });
});
