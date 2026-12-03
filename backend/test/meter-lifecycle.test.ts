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
import { DevicesController } from '../src/devices/devices.controller';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { MeterLifecycleEvent } from '../src/devices/meter-lifecycle-event.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { ReadingsService } from '../src/readings/readings.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { Customer } from '../src/customers/customer.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AlertsService } from '../src/alerts/alerts.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { BillingService } from '../src/billing/billing.service';
import { Bill } from '../src/billing/bill.entity';
import { BillAdjustment } from '../src/billing/bill-adjustment.entity';
import { BillDispute } from '../src/billing/bill-dispute.entity';
import { Tariff, TariffBlock } from '../src/billing/tariff.entity';
import { TariffService } from '../src/billing/tariff.service';
import { AuditLog } from '../src/audit/audit-log.entity';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { MeterLifecycleAndDeviceFields1710000009000 } from '../src/database/migrations/1710000009000-MeterLifecycleAndDeviceFields';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 2 Task 2.3 Meter Lifecycle & Billing Rollover Continuity Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let billingService: BillingService;

  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', lifecycleState: 'active', batteryPercent: 95, zone: 'Zone A' },
  });
  const lifecycleRepo = new InMemoryRepository<MeterLifecycleEvent>({
    defaults: { occurredAt: new Date() },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: { status: 'pending', executionTarget: 'HARDWARE', retryCount: 0, maxRetries: 3 },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.4, valveState: 'OPEN', connectivity: 'ONLINE', batteryPercent: 95 },
  });
  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential' },
    hiddenFields: ['passwordHash'],
  });
  const billRepo = new InMemoryRepository<Bill>({
    defaults: { status: 'pending', isEstimated: false, replacedMeterRolloverLiters: 0 },
  });
  const adjRepo = new InMemoryRepository<BillAdjustment>();
  const disputeRepo = new InMemoryRepository<BillDispute>();
  const tariffRepo = new InMemoryRepository<Tariff>({ defaults: { isActive: true, currency: 'ETB', version: 1 } });
  const blockRepo = new InMemoryRepository<TariffBlock>({ defaults: { unitSizeLiters: 100 } });
  const auditRepo = new InMemoryRepository<AuditLog>({ defaults: { status: 'SUCCESS' } });

  let adminToken: string;

  before(async () => {
    const customersProxy = {
      findOne: async (id: string) => {
        if (id === 'admin-lc') {
          return { id: 'admin-lc', name: 'Lifecycle Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' };
        }
        return customerRepo.findOneBy({ id });
      },
      findAll: async () => customerRepo.find(),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [DevicesController],
      providers: [
        DevicesService,
        ReadingsService,
        BillingService,
        TariffService,
        AuditService,
        JwtStrategy,
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(MeterLifecycleEvent), useValue: lifecycleRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        { provide: getRepositoryToken(BillAdjustment), useValue: adjRepo },
        { provide: getRepositoryToken(BillDispute), useValue: disputeRepo },
        { provide: getRepositoryToken(Tariff), useValue: tariffRepo },
        { provide: getRepositoryToken(TariffBlock), useValue: blockRepo },
        { provide: getRepositoryToken(AuditLog), useValue: auditRepo },
        { provide: CustomersService, useValue: customersProxy },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AlertsService, useValue: { createIfNotRecent: async () => null } },
        { provide: NotificationsService, useValue: { create: async () => ({}), notifyAdmins: async () => [] } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    billingService = moduleRef.get(BillingService);
    adminToken = jwtService.sign({ sub: 'admin-lc', role: 'admin', email: 'admin@test.local', name: 'Lifecycle Admin' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    deviceRepo.clear();
    lifecycleRepo.clear();
    readingRepo.clear();
    customerRepo.clear();
    billRepo.clear();
    tariffRepo.clear();
    blockRepo.clear();
    auditRepo.clear();

    const t = await tariffRepo.save(
      tariffRepo.create({
        id: 't-res-lc',
        name: 'Residential Standard',
        customerCategory: 'residential',
        fixedMonthlyChargeEtb: 20,
        effectiveFrom: '2026-01-01',
        isActive: true,
      }),
    );
    await blockRepo.save(
      blockRepo.create({
        tariffId: t.id,
        blockOrder: 1,
        minLiters: 0,
        maxLiters: null,
        ratePerUnitEtb: 5,
        unitSizeLiters: 100,
      }),
    );
  });

  it('tracks cradle-to-grave meter lifecycle events (inventory -> calibrated -> fault -> repaired -> decommissioned)', async () => {
    const reg = await invokeApp(app, '/api/admin/devices', {
      method: 'POST',
      token: adminToken,
      body: { meterId: 'M-LC-1', zone: 'Zone A', hardwareModel: 'AquaNode-v3' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.json.lifecycleState, 'inventory');

    for (const evt of [
      { eventType: 'calibrated', notes: 'Bench flow verified +-0.5%' },
      { eventType: 'fault', notes: 'Reed switch chatter detected' },
      { eventType: 'repaired', notes: 'Replaced magnetic pickup' },
      { eventType: 'decommissioned', notes: 'End of service life' },
    ]) {
      const res = await invokeApp(app, `/api/admin/devices/${reg.json.id}/lifecycle`, {
        method: 'POST',
        token: adminToken,
        body: evt,
      });
      assert.equal(res.status, 201);
    }

    const histRes = await invokeApp(app, '/api/admin/devices/M-LC-1/lifecycle', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.json.length, 5);

    const devRes = await invokeApp(app, '/api/admin/devices/M-LC-1', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(devRes.status, 200);
    assert.equal(devRes.json.lifecycleState, 'decommissioned');
    assert.equal(devRes.json.connectivity, 'OFFLINE');
    assert.ok(devRes.json.lastCalibratedAt);
    assert.equal(devRes.json.lifecycleEvents.length, 5);
  });

  it('transfers customer ownership on replacement and automatically rolls over old meter consumption into monthly billing', async () => {
    const cust = await customerRepo.save(
      customerRepo.create({
        id: 'cust-lc-1',
        name: 'Tesfaye B',
        email: 'tesfaye@test.local',
        meterId: 'M-OLD-1',
        category: 'residential',
      }),
    );

    const oldDev = await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-old-1',
        meterId: 'M-OLD-1',
        customerId: cust.id,
        zone: 'Zone A',
        connectivity: 'ONLINE',
        lifecycleState: 'active',
      }),
    );
    const newDev = await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-new-1',
        meterId: 'M-NEW-1',
        zone: 'Zone A',
        connectivity: 'ONLINE',
        lifecycleState: 'inventory',
      }),
    );

    // Prior month end: 1000 L; mid-October before failure: 1400 L => 400 L consumed on old meter
    await readingRepo.save([
      readingRepo.create({
        deviceId: oldDev.id,
        meterId: 'M-OLD-1',
        totalUsageLiters: 1000,
        timestamp: new Date('2026-09-30T23:00:00Z'),
      }),
      readingRepo.create({
        deviceId: oldDev.id,
        meterId: 'M-OLD-1',
        totalUsageLiters: 1400,
        timestamp: new Date('2026-10-14T10:00:00Z'),
      }),
    ]);

    const replaceRes = await invokeApp(app, `/api/admin/devices/${oldDev.id}/lifecycle`, {
      method: 'POST',
      token: adminToken,
      body: {
        eventType: 'replaced',
        newMeterId: 'M-NEW-1',
        occurredAt: '2026-10-15T12:00:00Z',
        notes: 'Upgraded faulty meter body',
      },
    });
    assert.equal(replaceRes.status, 201);
    assert.equal(replaceRes.json.oldDevice.lifecycleState, 'replaced');
    assert.equal(replaceRes.json.oldDevice.replacedByDeviceId, newDev.id);
    assert.equal(replaceRes.json.newDevice.customerId, cust.id);
    assert.equal(replaceRes.json.newDevice.lifecycleState, 'active');

    const updatedCust = await customerRepo.findOneBy({ id: cust.id });
    assert.equal(updatedCust?.meterId, 'M-NEW-1');

    // New meter records 250 L in remaining October period => total net usage = 400 + 250 = 650 L
    await readingRepo.save(
      readingRepo.create({
        deviceId: newDev.id,
        meterId: 'M-NEW-1',
        totalUsageLiters: 250,
        timestamp: new Date('2026-10-31T18:00:00Z'),
      }),
    );

    const runRes = await billingService.generateBillForCustomer({
      customerId: cust.id,
      periodStart: '2026-10-01',
      periodEnd: '2026-10-31',
    });
    assert.equal(runRes.created, true);
    assert.equal(runRes.bill.replacedMeterRolloverLiters, 400);
    assert.equal(runRes.bill.usageLiters, 650);
    assert.equal(runRes.bill.isEstimated, false);
    // 20 ETB fixed + (650/100)*5 = 20 + 32.5 = 52.5 ETB
    assert.equal(runRes.bill.amountEtb, 52.5);
  });

  it('executes migration 009 safely across PostgreSQL and SQLite schemas', async () => {
    const mig = new MeterLifecycleAndDeviceFields1710000009000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const created: string[] = [];
      const cols: string[] = [];
      await mig.up({
        connection: { options: { type: dbType } },
        hasTable: async (t: string) => t !== 'meter_lifecycle_events',
        hasColumn: async () => false,
        getTable: async () => ({ indices: [] }),
        createTable: async (tbl: any) => {
          created.push(tbl.name);
        },
        createIndex: async () => undefined,
        addColumn: async (t: string, c: any) => {
          cols.push(`${t}.${c.name}`);
        },
      } as any);
      assert.deepEqual(created, ['meter_lifecycle_events']);
      assert.ok(cols.includes('devices.lifecycleState'));
      assert.ok(cols.includes('devices.replacedByDeviceId'));
    }
  });
});
