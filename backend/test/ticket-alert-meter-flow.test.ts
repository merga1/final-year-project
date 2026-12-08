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
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { SupportTicketsController } from '../src/support-tickets/support-tickets.controller';
import { SupportTicketsService } from '../src/support-tickets/support-tickets.service';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { AlertsController } from '../src/alerts/alerts.controller';
import { AlertsService } from '../src/alerts/alerts.service';
import { Alert } from '../src/alerts/alert.entity';
import { LeakReport } from '../src/distribution/leak-report.entity';
import { DistributionPipeline } from '../src/distribution/distribution-pipeline.entity';
import { ReportsService } from '../src/reports/reports.service';
import { Bill } from '../src/billing/bill.entity';
import { Payment } from '../src/payments/payment.entity';
import { NrwReport } from '../src/nrw/nrw-report.entity';
import { CustomersService } from '../src/customers/customers.service';
import { Customer } from '../src/customers/customer.entity';
import { TechniciansService } from '../src/technicians/technicians.service';
import { Technician } from '../src/technicians/technician.entity';
import { DevicesService } from '../src/devices/devices.service';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { ReadingsService } from '../src/readings/readings.service';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { NotificationsService } from '../src/notifications/notifications.service';
import { Notification } from '../src/notifications/notification.entity';
import { BillingService } from '../src/billing/billing.service';
import { PaymentsService } from '../src/payments/payments.service';
import { AuditLog } from '../src/audit/audit-log.entity';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Ticket, Water Meter Request & Alert Lifecycle Flow Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let devicesService: DevicesService;

  const customerRepo = new InMemoryRepository<Customer>({
    hiddenFields: ['passwordHash'],
    defaults: { role: 'customer', accountStatus: 'active', zone: 'Zone A', category: 'residential' },
  });
  const techRepo = new InMemoryRepository<Technician>({
    hiddenFields: ['passwordHash'],
    defaults: {
      accountStatus: 'active',
      status: 'on_duty',
      mustChangePassword: false,
      zone: 'Zone A',
      currentJobCount: 0,
      completedRepairs: 0,
    },
  });
  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'OFFLINE', valveState: 'OPEN', batteryPercent: 95, zone: 'Zone A' },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: { status: 'pending', executionTarget: 'HARDWARE', retryCount: 0, maxRetries: 3 },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({ hiddenFields: ['secretHash'] });
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.4, valveState: 'OPEN', connectivity: 'ONLINE', batteryPercent: 95 },
  });
  const ticketRepo = new InMemoryRepository<SupportTicket>({
    defaults: { status: 'pending', priority: 'Medium' },
  });
  const alertRepo = new InMemoryRepository<Alert>({
    defaults: { acknowledged: false, severity: 'warning' },
  });
  const leakRepo = new InMemoryRepository<LeakReport>({
    defaults: { status: 'reported', severity: 'medium' },
  });
  const pipelineRepo = new InMemoryRepository<DistributionPipeline>({
    defaults: { status: 'operational', pipelineTier: 'main' },
  });
  const billRepo = new InMemoryRepository<Bill>();
  const paymentRepo = new InMemoryRepository<Payment>();
  const nrwRepo = new InMemoryRepository<NrwReport>();
  const notifRepo = new InMemoryRepository<Notification>({ defaults: { read: false } });
  const auditRepo = new InMemoryRepository<AuditLog>({ defaults: { status: 'SUCCESS' } });

  let adminToken: string;
  let custNoMeterToken: string;
  let custWithMeterToken: string;
  let tech1Token: string;

  before(async () => {
    const notificationsStub = {
      create: async (n: any) => notifRepo.save(notifRepo.create(n)),
      notifyAdmins: async (n: any) => [await notifRepo.save(notifRepo.create({ ...n, audience: 'admin', userId: 'admin-1' }))],
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [AppController, SupportTicketsController, AlertsController],
      providers: [
        AppService,
        SupportTicketsService,
        AlertsService,
        ReportsService,
        CustomersService,
        TechniciansService,
        DevicesService,
        ReadingsService,
        AuditService,
        JwtStrategy,
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Technician), useValue: techRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(LeakReport), useValue: leakRepo },
        { provide: getRepositoryToken(DistributionPipeline), useValue: pipelineRepo },
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: getRepositoryToken(NrwReport), useValue: nrwRepo },
        { provide: getRepositoryToken(AuditLog), useValue: auditRepo },
        { provide: NotificationsService, useValue: notificationsStub },
        {
          provide: BillingService,
          useValue: { findByCustomer: async () => [], countByStatus: async () => 0, totalCollected: async () => 0, totalPending: async () => 0 },
        },
        { provide: PaymentsService, useValue: { countByStatus: async () => 0 } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    devicesService = moduleRef.get(DevicesService);

    adminToken = jwtService.sign({ sub: 'admin-1', role: 'admin', email: 'admin@test.local', name: 'Ops Admin' });
    custNoMeterToken = jwtService.sign({ sub: 'cust-no-meter', role: 'customer', email: 'nometer@test.local', name: 'Selam T', meterId: null });
    custWithMeterToken = jwtService.sign({ sub: 'cust-has-meter', role: 'customer', email: 'hasmeter@test.local', name: 'Dawit B', meterId: 'WM-OWNED-1' });
    tech1Token = jwtService.sign({ sub: 'tech-1', technicianId: 'tech-1', role: 'technician', email: 'tech1@test.local', name: 'Tadesse K' });
  });

  beforeEach(async () => {
    customerRepo.clear();
    techRepo.clear();
    deviceRepo.clear();
    ticketRepo.clear();
    alertRepo.clear();
    notifRepo.clear();
    auditRepo.clear();

    await customerRepo.save([
      customerRepo.create({
        id: 'admin-1',
        name: 'Ops Admin',
        email: 'admin@test.local',
        role: 'admin',
        accountStatus: 'active',
      }),
      customerRepo.create({
        id: 'cust-no-meter',
        name: 'Selam T',
        email: 'nometer@test.local',
        address: 'Bole Subcity H-102',
        role: 'customer',
        meterId: null as any,
        accountStatus: 'active',
      }),
      customerRepo.create({
        id: 'cust-has-meter',
        name: 'Dawit B',
        email: 'hasmeter@test.local',
        address: 'Kirkos H-12',
        role: 'customer',
        meterId: 'WM-OWNED-1',
        accountStatus: 'active',
      }),
    ]);

    await techRepo.save([
      techRepo.create({ id: 'tech-1', name: 'Tadesse K', email: 'tech1@test.local', currentJobCount: 0, completedRepairs: 0 }),
      techRepo.create({ id: 'tech-2', name: 'Abebe M', email: 'tech2@test.local', currentJobCount: 0, completedRepairs: 0 }),
    ]);

    await deviceRepo.save([
      deviceRepo.create({ id: 'dev-uuid-avail', meterId: 'WM-AVAIL-1', customerId: null as any, connectivity: 'OFFLINE', zone: 'Zone A' }),
      deviceRepo.create({ id: 'dev-uuid-owned', meterId: 'WM-OWNED-1', customerId: 'cust-has-meter', connectivity: 'ONLINE', zone: 'Zone A' }),
    ]);
  });

  after(async () => {
    if (app) await app.close();
  });

  it('keeps technician workload synchronized across assign, unassign, reassign, resolve, close, reopen, and cancel', async () => {
    const created = await invokeApp(app, '/api/mobile/support-tickets', {
      method: 'POST',
      token: custWithMeterToken,
      body: { type: 'Sensor Issue', issue: 'Sensor drift', description: 'Needs calibration' },
    });
    assert.equal(created.status, 201);
    const id = created.json.id;

    // 1. Assign tech-1 without explicit status -> auto-advances to assigned & increments workload
    const assign = await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { technicianId: 'tech-1' },
    });
    assert.equal(assign.status, 200);
    assert.equal(assign.json.status, 'assigned');
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 1);

    // 2. Reassign tech-1 -> tech-2
    const reassign = await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { technicianId: 'tech-2', status: 'assigned' },
    });
    assert.equal(reassign.status, 200);
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 0);
    assert.equal((await techRepo.findOneBy({ id: 'tech-2' }))!.currentJobCount, 1);

    // 3. Unassign tech-2 -> workload must decrement to 0
    const unassign = await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { technicianId: null, status: 'pending' },
    });
    assert.equal(unassign.status, 200);
    assert.equal((await techRepo.findOneBy({ id: 'tech-2' }))!.currentJobCount, 0);

    // 4. Re-assign tech-1 then Admin resolves -> decrements currentJobCount & increments completedRepairs
    await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { technicianId: 'tech-1', status: 'assigned' },
    });
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 1);

    await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'resolved', notes: 'Resolved by ops' },
    });
    let t1 = (await techRepo.findOneBy({ id: 'tech-1' }))!;
    assert.equal(t1.currentJobCount, 0);
    assert.equal(t1.completedRepairs, 1);

    // 5. Closing an already-resolved ticket must NOT double-decrement
    await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'closed' },
    });
    t1 = (await techRepo.findOneBy({ id: 'tech-1' }))!;
    assert.equal(t1.currentJobCount, 0);
    assert.equal(t1.completedRepairs, 1);

    // 6. Reopening to assigned re-increments workload, and cancelling clears workload cleanly
    await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'assigned' },
    });
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 1);

    await invokeApp(app, `/api/admin/support-tickets/${id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'cancelled', technicianId: null },
    });
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 0);
  });

  it('enforces Water Meter Request guards, canonical meterId linking, GPS check, rework rejection, and approval', async () => {
    // Customer WITH a meter cannot submit a new Water Meter Request
    const alreadyOwned = await invokeApp(app, '/api/mobile/support-tickets', {
      method: 'POST',
      token: custWithMeterToken,
      body: { type: 'Water Meter Request', issue: 'Water Meter Request', description: 'Want a meter' },
    });
    assert.equal(alreadyOwned.status, 400);

    // Customer without meter submits Water Meter Request -> address auto-filled from profile
    const req1 = await invokeApp(app, '/api/mobile/support-tickets', {
      method: 'POST',
      token: custNoMeterToken,
      body: { type: 'Water Meter Request', issue: 'Water Meter Request', description: 'New home connection' },
    });
    assert.equal(req1.status, 201);
    assert.equal(req1.json.customerAddress, 'Bole Subcity H-102');

    // Second active Water Meter Request blocked with 409 Conflict
    const reqDup = await invokeApp(app, '/api/mobile/support-tickets', {
      method: 'POST',
      token: custNoMeterToken,
      body: { type: 'Water Meter Request', issue: 'Water Meter Request', description: 'Duplicate request' },
    });
    assert.equal(reqDup.status, 409);

    // Admin tries assigning an already-owned meter WM-OWNED-1 -> blocked with 409
    const conflictAssign = await invokeApp(app, `/api/admin/support-tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { deviceId: 'WM-OWNED-1', technicianId: 'tech-1', status: 'assigned' },
    });
    assert.equal(conflictAssign.status, 409);

    // Admin assigns available meter by UUID ('dev-uuid-avail') + tech-1 -> normalizes ticket.deviceId to 'WM-AVAIL-1'
    const okAssign = await invokeApp(app, `/api/admin/support-tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { deviceId: 'dev-uuid-avail', technicianId: 'tech-1', status: 'assigned' },
    });
    assert.equal(okAssign.status, 200);
    assert.equal(okAssign.json.deviceId, 'WM-AVAIL-1');

    // Technician accepts & tries marking complete without GPS location -> 400
    await invokeApp(app, `/api/technician/tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: tech1Token,
      body: { status: 'accepted' },
    });
    const noGps = await invokeApp(app, `/api/technician/tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: tech1Token,
      body: { status: 'awaiting_customer', notes: 'Done' },
    });
    assert.equal(noGps.status, 400);

    // Technician records GPS coordinates & marks awaiting_customer
    const setLoc = await invokeApp(app, `/api/technician/tickets/${req1.json.id}/meter-location`, {
      method: 'PATCH',
      token: tech1Token,
      body: { latitude: 9.0105, longitude: 38.7612 },
    });
    assert.equal(setLoc.status, 200);

    const complete1 = await invokeApp(app, `/api/technician/tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: tech1Token,
      body: { status: 'awaiting_customer', notes: 'Installed meter at gate' },
    });
    assert.equal(complete1.status, 200);
    assert.equal(complete1.json.status, 'awaiting_customer');

    // Customer rejects -> moves back to in_progress
    const reject = await invokeApp(app, `/api/mobile/support-tickets/${req1.json.id}/decision`, {
      method: 'PATCH',
      token: custNoMeterToken,
      body: { decision: 'reject', notes: 'Seal is loose' },
    });
    assert.equal(reject.status, 200);
    assert.equal(reject.json.status, 'in_progress');

    // Technician re-completes & customer approves -> resolved + device ONLINE + workload updated
    await invokeApp(app, `/api/technician/tickets/${req1.json.id}`, {
      method: 'PATCH',
      token: tech1Token,
      body: { status: 'awaiting_customer', notes: 'Tightened seal and tested' },
    });
    const approve = await invokeApp(app, `/api/mobile/support-tickets/${req1.json.id}/decision`, {
      method: 'PATCH',
      token: custNoMeterToken,
      body: { decision: 'approve', notes: 'Looks good' },
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.json.status, 'resolved');
    assert.equal((await deviceRepo.findOneBy({ meterId: 'WM-AVAIL-1' }))!.connectivity, 'ONLINE');
    assert.equal((await customerRepo.findOneBy({ id: 'cust-no-meter' }))!.meterId, 'WM-AVAIL-1');
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.currentJobCount, 0);
    assert.equal((await techRepo.findOneBy({ id: 'tech-1' }))!.completedRepairs, 1);
  });

  it('finds customer alerts past 50 global alerts, propagates customerId, and updates tech workload on escalation', async () => {
    // Low battery + water quality telemetry sets customerId on generated alerts
    await devicesService.ingestReading({
      meterId: 'WM-OWNED-1',
      flowRateLpm: 2,
      totalUsageLiters: 500,
      turbidityNtu: 6.5,
      valveState: 'OPEN',
      batteryPercent: 12,
    });
    const ownedAlerts = await alertRepo.find({ where: { meterId: 'WM-OWNED-1' } });
    assert.ok(ownedAlerts.length >= 2);
    assert.ok(ownedAlerts.every((a) => a.customerId === 'cust-has-meter'));

    // Flood 60 newer alerts for unrelated meters so a naive take:50 global query would hide ownedAlerts
    for (let i = 0; i < 60; i++) {
      await alertRepo.save(
        alertRepo.create({
          deviceId: `dev-other-${i}`,
          meterId: `WM-OTHER-${i}`,
          customerId: `cust-other-${i}`,
          type: 'DEVICE_OFFLINE',
          message: `Other meter offline ${i}`,
          severity: 'warning',
          createdAt: new Date(Date.now() + 10_000 + i * 100),
        }),
      );
    }

    // Even if JWT had no meterId (stale token after meter install), customer lookup still finds alerts
    const staleJwtRes = await invokeApp(app, '/api/mobile/alerts', {
      method: 'GET',
      token: jwtService.sign({ sub: 'cust-has-meter', role: 'customer', email: 'hasmeter@test.local', name: 'Dawit B', meterId: null }),
    });
    assert.equal(staleJwtRes.status, 200);
    assert.ok(staleJwtRes.json.some((a: any) => a.meterId === 'WM-OWNED-1'));

    // Escalate alert with technician assignment -> sets technicianName, increments workload, notifies tech & customer
    const targetAlert = ownedAlerts[0];
    const esc = await invokeApp(app, `/api/admin/alerts/${targetAlert.id}/escalate`, {
      method: 'POST',
      token: adminToken,
      body: {
        technicianId: 'tech-2',
        priority: 'High',
        type: 'SENSOR',
        notes: 'Flush pipe and inspect turbidity probe',
      },
    });
    assert.equal(esc.status, 201);
    assert.equal(esc.json.ticket.technicianId, 'tech-2');
    assert.equal(esc.json.ticket.technicianName, 'Abebe M');
    assert.equal(esc.json.alert.escalatedTicketId, esc.json.ticket.id);
    assert.equal((await techRepo.findOneBy({ id: 'tech-2' }))!.currentJobCount, 1);

    const notifs = await notifRepo.find();
    assert.ok(notifs.some((n) => n.userId === 'tech-2' && n.audience === 'technician' && n.relatedId === esc.json.ticket.id));
    assert.ok(notifs.some((n) => n.userId === 'cust-has-meter' && n.audience === 'customer' && n.relatedId === esc.json.ticket.id));
  });

  it('surfaces open distribution leak reports in /api/admin/alerts without double-counting Overview KPIs and auto-acknowledges on repair', async () => {
    leakRepo.clear();
    pipelineRepo.clear();
    const pipe = await pipelineRepo.save(
      pipelineRepo.create({
        id: 'pipe-trunk-1',
        code: 'PL-BOLE-01',
        name: 'Bole Trunk',
        operationalZone: 'Zone A',
        pathCoordinates: [[9.01, 38.75], [9.02, 38.76]],
      }),
    );
    const leak = await leakRepo.save(
      leakRepo.create({
        id: 'leak-bole-1',
        pipelineId: pipe.id,
        operationalZone: 'Zone A',
        latitude: 9.015,
        longitude: 38.755,
        severity: 'high',
        status: 'reported',
        estimatedLossLitersPerHour: 240,
        description: 'Visible surface wetness near Bole trunk tee',
        reportedAt: new Date(),
      }),
    );

    // /api/admin/alerts syncs open leak report into alerts list cleanly
    const alertsRes = await invokeApp(app, '/api/admin/alerts', { method: 'GET', token: adminToken });
    assert.equal(alertsRes.status, 200);
    const synced = alertsRes.json.find((a: any) => a.ruleCode === `LEAK_REPORT_${leak.id}`);
    assert.ok(synced, 'Expected open distribution leak to appear in /api/admin/alerts');
    assert.equal(synced.severity, 'critical');
    assert.equal(synced.zone, 'Zone A');
    assert.equal(synced.meterId, 'PL-BOLE-01');
    assert.equal(synced.acknowledged, false);

    // Executive KPI activeLeakAlerts must still be 1 (no double-count between leakRepo + synced alert)
    const reportsService = app.get(ReportsService);
    const kpis = await reportsService.getExecutiveKpis();
    assert.equal(kpis.activeLeakAlerts, 1);

    // Escalating the synced distribution leak alert links leak.ticketId too
    const escLeak = await invokeApp(app, `/api/admin/alerts/${synced.id}/escalate`, {
      method: 'POST',
      token: adminToken,
      body: { technicianId: 'tech-1', autoAcknowledge: false },
    });
    assert.equal(escLeak.status, 201);
    assert.equal((await leakRepo.findOneBy({ id: leak.id }))!.ticketId, escLeak.json.ticket.id);

    // Marking the leak repaired auto-acknowledges the synced alert
    await leakRepo.update(leak.id, { status: 'repaired', repairedAt: new Date() });
    const afterRepairRes = await invokeApp(app, '/api/admin/alerts', { method: 'GET', token: adminToken });
    const syncedAfter = afterRepairRes.json.find((a: any) => a.id === synced.id);
    assert.equal(syncedAfter.acknowledged, true);
  });
});
