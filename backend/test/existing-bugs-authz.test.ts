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
import { CustomersController } from '../src/customers/customers.controller';
import { CustomersService } from '../src/customers/customers.service';
import { Customer } from '../src/customers/customer.entity';
import { DevicesController } from '../src/devices/devices.controller';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { AlertsController } from '../src/alerts/alerts.controller';
import { AlertsService } from '../src/alerts/alerts.service';
import { Alert } from '../src/alerts/alert.entity';
import { SupportTicketsController } from '../src/support-tickets/support-tickets.controller';
import { SupportTicketsService } from '../src/support-tickets/support-tickets.service';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { ReadingsController } from '../src/readings/readings.controller';
import { ReadingsService } from '../src/readings/readings.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { Bill } from '../src/billing/bill.entity';
import { TechniciansService } from '../src/technicians/technicians.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { SupportTicketNullableCustomer1710000007000 } from '../src/database/migrations/1710000007000-SupportTicketNullableCustomer';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 7 Frontend/Backend Contract Fixes & Authorization Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential', zone: 'Zone A' },
    hiddenFields: ['passwordHash'],
  });
  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 95, zone: 'Zone A', isSimulated: false },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: { status: 'pending', executionTarget: 'HARDWARE', retryCount: 0, maxRetries: 3 },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.4, valveState: 'OPEN', connectivity: 'ONLINE', batteryPercent: 95 },
  });
  const alertRepo = new InMemoryRepository<Alert>({
    defaults: { acknowledged: false, severity: 'warning' },
  });
  const ticketRepo = new InMemoryRepository<SupportTicket>({
    defaults: { status: 'pending', priority: 'Medium', customerName: 'Customer' },
  });
  const billRepo = new InMemoryRepository<Bill>({
    defaults: { status: 'pending', isEstimated: false },
  });

  const adminId = 'admin-t7';
  const customerId = 'cust-t7-1';
  const otherCustomerId = 'cust-t7-2';
  const techId = 'tech-t7-1';

  let adminToken: string;
  let customerToken: string;
  let technicianToken: string;

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [
        CustomersController,
        DevicesController,
        AlertsController,
        SupportTicketsController,
        ReadingsController,
      ],
      providers: [
        CustomersService,
        DevicesService,
        AlertsService,
        SupportTicketsService,
        ReadingsService,
        JwtStrategy,
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        {
          provide: TechniciansService,
          useValue: {
            findOne: async (id: string) =>
              id === techId
                ? { id: techId, name: 'Tech Abebe', email: 'tech@test.local', accountStatus: 'active', status: 'on_duty', activeJobCount: 0 }
                : null,
            update: async () => undefined,
          },
        },
        { provide: NotificationsService, useValue: { create: async () => ({}), notifyAdmins: async () => [] } },
        { provide: AuditService, useValue: { record: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local', name: 'Ops Admin' });
    customerToken = jwtService.sign({ sub: customerId, role: 'customer', email: 'selam@test.local', name: 'Selam Tadesse', meterId: 'M-T7-1' });
    technicianToken = jwtService.sign({ sub: techId, role: 'technician', technicianId: techId, email: 'tech@test.local', name: 'Tech Abebe' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    customerRepo.clear();
    deviceRepo.clear();
    commandRepo.clear();
    credentialRepo.clear();
    readingRepo.clear();
    alertRepo.clear();
    ticketRepo.clear();
    billRepo.clear();

    await customerRepo.save(
      customerRepo.create({
        id: adminId,
        name: 'Ops Admin',
        firstName: 'Ops',
        lastName: 'Admin',
        email: 'admin@test.local',
        passwordHash: '$2b$10$hiddenadminhash',
        role: 'admin',
        accountStatus: 'active',
      }),
    );

    await customerRepo.save(
      customerRepo.create({
        id: customerId,
        name: 'Selam Tadesse',
        firstName: 'Selam',
        lastName: 'Tadesse',
        email: 'selam@test.local',
        phone: '+251911223344',
        passwordHash: '$2b$10$hiddencusthash',
        role: 'customer',
        accountStatus: 'active',
        meterId: 'M-T7-1',
        zone: 'Bole',
        category: 'residential',
      }),
    );

    await customerRepo.save(
      customerRepo.create({
        id: otherCustomerId,
        name: 'Dawit Kebede',
        firstName: 'Dawit',
        lastName: 'Kebede',
        email: 'dawit@test.local',
        passwordHash: '$2b$10$hiddenotherhash',
        role: 'customer',
        accountStatus: 'active',
      }),
    );

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-t7-1',
        meterId: 'M-T7-1',
        customerId,
        zone: 'Bole',
        simNumber: 'SIM-9901',
        firmwareVersion: 'v2.4.1',
        connectivity: 'ONLINE',
        valveState: 'OPEN',
        batteryPercent: 88,
      }),
    );

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-t7-unassigned',
        meterId: 'M-T7-FREE',
        customerId: undefined,
        zone: 'Kirkos',
        connectivity: 'WARNING',
        valveState: 'OPEN',
        batteryPercent: 45,
      }),
    );
  });

  it('enriches GET /api/admin/customers/:id with recentBills, openTickets, recentAlerts & supports PATCH updates', async () => {
    await billRepo.save(
      billRepo.create({
        id: 'bill-t7-1',
        customerId,
        customerName: 'Selam Tadesse',
        billingPeriod: '2026-10',
        usageLiters: 5200,
        amountEtb: 410,
        status: 'pending',
        periodStart: '2026-10-01',
        periodEnd: '2026-10-31',
        dueDate: '2026-11-10',
      }),
    );

    await ticketRepo.save([
      ticketRepo.create({
        id: 'tick-open-1',
        customerId,
        customerName: 'Selam Tadesse',
        type: 'LEAK',
        issue: 'Pipe drip',
        status: 'in_progress',
      }),
      ticketRepo.create({
        id: 'tick-closed-1',
        customerId,
        customerName: 'Selam Tadesse',
        type: 'BILLING',
        issue: 'Old dispute',
        status: 'resolved',
      }),
    ]);

    await alertRepo.save(
      alertRepo.create({
        id: 'alert-linked-1',
        deviceId: 'dev-t7-1',
        meterId: 'M-T7-1',
        type: 'WATER_QUALITY',
        message: 'Turbidity elevated',
        severity: 'warning',
      }),
    );

    const detailRes = await invokeApp(app, `/api/admin/customers/${customerId}`, {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.json.phone, '+251911223344');
    assert.equal((detailRes.json as any).passwordHash, undefined);
    assert.equal(detailRes.json.recentBills.length, 1);
    assert.equal(detailRes.json.recentBills[0].amountEtb, 410);
    assert.equal(detailRes.json.openTickets.length, 1);
    assert.equal(detailRes.json.openTickets[0].id, 'tick-open-1');
    assert.equal(detailRes.json.recentAlerts.length, 1);
    assert.equal(detailRes.json.recentAlerts[0].meterId, 'M-T7-1');

    // Verify PATCH /api/admin/customers/:id updates status & device link cleanly
    const patchRes = await invokeApp(app, `/api/admin/customers/${otherCustomerId}`, {
      method: 'PATCH',
      token: adminToken,
      body: { meterId: 'M-T7-FREE', accountStatus: 'suspended' },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.meterId, 'M-T7-FREE');
    assert.equal(patchRes.json.accountStatus, 'suspended');
  });

  it('enriches GET /api/admin/devices/:id with latestReading & monthlyUsageLiters and GET /api/admin/alerts without misattributing unassigned meters', async () => {
    const startTs = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 2, 8, 0, 0));
    const endTs = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 2, 12, 0, 0));

    await readingRepo.save([
      readingRepo.create({
        id: 'rd-1',
        deviceId: 'dev-t7-1',
        meterId: 'M-T7-1',
        flowRateLpm: 6.2,
        totalUsageLiters: 1000,
        turbidityNtu: 0.4,
        timestamp: startTs,
      }),
      readingRepo.create({
        id: 'rd-2',
        deviceId: 'dev-t7-1',
        meterId: 'M-T7-1',
        flowRateLpm: 11.4,
        totalUsageLiters: 1350,
        turbidityNtu: 0.7,
        timestamp: endTs,
      }),
    ]);

    const devRes = await invokeApp(app, '/api/admin/devices/dev-t7-1', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(devRes.status, 200);
    assert.equal(devRes.json.meterId, 'M-T7-1');
    assert.equal(devRes.json.simNumber, 'SIM-9901');
    assert.equal(devRes.json.firmwareVersion, 'v2.4.1');
    assert.equal(devRes.json.latestReading.flowRateLpm, 11.4);
    assert.equal(devRes.json.latestReading.totalUsageLiters, 1350);
    assert.equal(devRes.json.monthlyUsageLiters, 350);

    await alertRepo.save([
      alertRepo.create({
        id: 'al-assigned',
        deviceId: 'dev-t7-1',
        meterId: 'M-T7-1',
        type: 'HIGH_USAGE',
        message: 'High usage on assigned meter',
        severity: 'warning',
      }),
      alertRepo.create({
        id: 'al-free',
        deviceId: 'dev-t7-unassigned',
        meterId: 'M-T7-FREE',
        type: 'LOW_BATTERY',
        message: 'Low battery on unassigned node',
        severity: 'warning',
      }),
    ]);

    const alertsRes = await invokeApp(app, '/api/admin/alerts', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(alertsRes.status, 200);
    const assigned = alertsRes.json.find((a: any) => a.id === 'al-assigned');
    const unassigned = alertsRes.json.find((a: any) => a.id === 'al-free');
    assert.equal(assigned.customerId, customerId);
    assert.equal(assigned.customerName, 'Selam Tadesse');
    assert.equal(assigned.zone, 'Bole');
    assert.equal(unassigned.customerId, null);
    assert.equal(unassigned.customerName, null);
    assert.equal(unassigned.zone, 'Kirkos');

    // Escalate unassigned meter alert -> must keep customerId null instead of customers[0]
    const ticketRes = await invokeApp(app, '/api/admin/support-tickets', {
      method: 'POST',
      token: adminToken,
      body: {
        deviceId: 'M-T7-FREE',
        type: 'MAINTENANCE',
        issue: '[Alert] Low battery on unassigned node',
        priority: 'Medium',
        technicianId: techId,
      },
    });
    assert.equal(ticketRes.status, 201);
    assert.equal(ticketRes.json.customerId, null);
    assert.equal(ticketRes.json.customerName, 'Meter M-T7-FREE');
    assert.equal(ticketRes.json.status, 'assigned');
  });

  it('enforces authorization boundaries across admin, customer, technician, and unauthenticated requests', async () => {
    // Unauthenticated denied on all protected namespaces
    for (const [method, url] of [
      ['GET', '/api/admin/customers'],
      ['GET', '/api/admin/devices'],
      ['GET', '/api/admin/alerts'],
      ['GET', '/api/mobile/readings'],
      ['GET', '/api/mobile/support-tickets'],
      ['GET', '/api/technician/tickets'],
    ] as const) {
      const res = await invokeApp(app, url, { method });
      assert.equal(res.status, 401, `Expected 401 for unauthenticated ${method} ${url}`);
    }

    // Customer denied on admin and technician routes
    for (const [method, url] of [
      ['GET', `/api/admin/customers/${customerId}`],
      ['GET', '/api/admin/devices/dev-t7-1'],
      ['GET', '/api/admin/alerts'],
      ['POST', '/api/admin/support-tickets'],
      ['GET', '/api/technician/tickets'],
    ] as const) {
      const res = await invokeApp(app, url, {
        method,
        token: customerToken,
      });
      assert.equal(res.status, 403, `Expected 403 for customer ${method} ${url}`);
    }

    // Technician denied on admin and mobile customer routes
    for (const [method, url] of [
      ['GET', '/api/admin/alerts'],
      ['GET', '/api/admin/devices'],
      ['GET', '/api/mobile/readings'],
      ['GET', '/api/mobile/support-tickets'],
    ] as const) {
      const res = await invokeApp(app, url, {
        method,
        token: technicianToken,
      });
      assert.equal(res.status, 403, `Expected 403 for technician ${method} ${url}`);
    }

    // Customer cannot view another customer's support ticket
    await ticketRepo.save(
      ticketRepo.create({
        id: 'other-cust-tick',
        customerId: otherCustomerId,
        customerName: 'Dawit Kebede',
        type: 'LEAK',
        issue: 'Private issue',
        status: 'open',
      }),
    );
    const foreignTicketRes = await invokeApp(app, '/api/mobile/support-tickets/other-cust-tick', {
      method: 'GET',
      token: customerToken,
    });
    assert.equal(foreignTicketRes.status, 404);
  });

  it('executes migration 007 safely on both PostgreSQL and SQLite schemas', async () => {
    const mig = new SupportTicketNullableCustomer1710000007000();

    const pgQueries: string[] = [];
    await mig.up({
      connection: { options: { type: 'postgres' } },
      hasTable: async () => true,
      getTable: async () => ({
        findColumnByName: () => ({ name: 'customerId', type: 'varchar', isNullable: false }),
      }),
      query: async (sql: string) => {
        pgQueries.push(sql);
      },
    } as any);
    assert.equal(pgQueries.length, 1);
    assert.match(pgQueries[0], /ALTER COLUMN "customerId" DROP NOT NULL/);

    let changedCol: any = null;
    await mig.up({
      connection: { options: { type: 'better-sqlite3' } },
      hasTable: async () => true,
      getTable: async () => ({
        findColumnByName: () => ({ name: 'customerId', type: 'varchar', isNullable: false }),
      }),
      changeColumn: async (_tbl: string, _old: any, next: any) => {
        changedCol = next;
      },
    } as any);
    assert.equal(changedCol?.name, 'customerId');
    assert.equal(changedCol?.isNullable, true);
  });
});
