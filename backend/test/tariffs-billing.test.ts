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
import { TariffController } from '../src/billing/tariff.controller';
import { TariffService } from '../src/billing/tariff.service';
import { BillingController } from '../src/billing/billing.controller';
import { BillingService } from '../src/billing/billing.service';
import { BillingSchedulerService } from '../src/billing/billing-scheduler.service';
import { Tariff, TariffBlock } from '../src/billing/tariff.entity';
import { Bill } from '../src/billing/bill.entity';
import { BillAdjustment } from '../src/billing/bill-adjustment.entity';
import { BillDispute } from '../src/billing/bill-dispute.entity';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { ReadingsService } from '../src/readings/readings.service';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { TariffsBillingAndDisputes1710000004000 } from '../src/database/migrations/1710000004000-TariffsBillingAndDisputes';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 4 Tariffs, Block Pricing, Scheduled Billing & Disputes Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let tariffService: TariffService;
  let billingService: BillingService;
  let schedulerService: BillingSchedulerService;

  const tariffRepo = new InMemoryRepository<Tariff>({
    defaults: { currency: 'ETB', isActive: true, version: 1, fixedMonthlyChargeEtb: 0 },
  });
  const blockRepo = new InMemoryRepository<TariffBlock>({ defaults: { unitSizeLiters: 100 } });
  const billRepo = new InMemoryRepository<Bill>({
    defaults: { fixedChargeEtb: 0, consumptionChargeEtb: 0, adjustmentEtb: 0, isEstimated: false, status: 'pending' },
  });
  const adjustmentRepo = new InMemoryRepository<BillAdjustment>();
  const disputeRepo = new InMemoryRepository<BillDispute>({ defaults: { status: 'open' } });
  const readingRepo = new InMemoryRepository<DeviceReading>();

  const emittedNotifications: any[] = [];

  const adminId = 'admin-uuid-1';
  const resCustId = 'cust-res-1';
  const comCustId = 'cust-com-1';
  const missingMeterCustId = 'cust-est-1';

  const mockCustomers: any[] = [
    {
      id: resCustId,
      name: 'Alice Residential',
      email: 'alice@test.local',
      role: 'customer',
      accountStatus: 'active',
      category: 'residential',
      meterId: 'M-RES-1',
    },
    {
      id: comCustId,
      name: 'Beta Hotel',
      email: 'hotel@test.local',
      role: 'customer',
      accountStatus: 'active',
      category: 'commercial',
      meterId: 'M-COM-1',
    },
    {
      id: missingMeterCustId,
      name: 'Charlie Missing',
      email: 'charlie@test.local',
      role: 'customer',
      accountStatus: 'active',
      category: 'residential',
      meterId: 'M-MISSING-1',
    },
  ];

  let adminToken: string;
  let resCustToken: string;

  before(async () => {
    const stubCustomersService = {
      findAll: async () => mockCustomers,
      findOne: async (id: string) => {
        if (id === adminId) {
          return { id: adminId, name: 'Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active', meterId: null };
        }
        return mockCustomers.find((c) => c.id === id) ?? null;
      },
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [TariffController, BillingController],
      providers: [
        TariffService,
        BillingService,
        BillingSchedulerService,
        ReadingsService,
        JwtStrategy,
        { provide: getRepositoryToken(Tariff), useValue: tariffRepo },
        { provide: getRepositoryToken(TariffBlock), useValue: blockRepo },
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        { provide: getRepositoryToken(BillAdjustment), useValue: adjustmentRepo },
        { provide: getRepositoryToken(BillDispute), useValue: disputeRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: CustomersService, useValue: stubCustomersService },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
        {
          provide: NotificationsService,
          useValue: {
            create: async (n: any) => {
              emittedNotifications.push(n);
              return n;
            },
            notifyAdmins: async (n: any) => {
              emittedNotifications.push({ ...n, audience: 'admin' });
              return [];
            },
          },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    tariffService = moduleRef.get(TariffService);
    billingService = moduleRef.get(BillingService);
    schedulerService = moduleRef.get(BillingSchedulerService);

    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local' });
    resCustToken = jwtService.sign({ sub: resCustId, role: 'customer', email: 'alice@test.local', meterId: 'M-RES-1' });
  });

  beforeEach(() => {
    tariffRepo.clear();
    blockRepo.clear();
    billRepo.clear();
    adjustmentRepo.clear();
    disputeRepo.clear();
    readingRepo.clear();
    emittedNotifications.length = 0;
  });

  after(async () => {
    if (app) await app.close();
  });

  it('creates category block tariffs, preserves history on updates, and computes progressive charges accurately', async () => {
    // 1. Create residential block tariff: Fixed 25 ETB, [0..5000L @ 3/100L], [5000..15000L @ 5/100L], [15000+ @ 8/100L]
    const createRes = await invokeApp(app, '/api/admin/tariffs', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Residential Standard',
        customerCategory: 'residential',
        fixedMonthlyChargeEtb: 25,
        effectiveFrom: '2026-01-01',
        blocks: [
          { minLiters: 0, maxLiters: 5000, ratePerUnitEtb: 3, unitSizeLiters: 100 },
          { minLiters: 5000, maxLiters: 15000, ratePerUnitEtb: 5, unitSizeLiters: 100 },
          { minLiters: 15000, maxLiters: null, ratePerUnitEtb: 8, unitSizeLiters: 100 },
        ],
      },
    });
    assert.equal(createRes.status, 201);
    const v1TariffId = createRes.json.id;

    // 7,000L -> 25 fixed + (5000/100)*3 + (2000/100)*5 = 25 + 150 + 100 = 275 ETB
    const calc = tariffService.calculateCharges(createRes.json, 7000);
    assert.equal(calc.fixedChargeEtb, 25);
    assert.equal(calc.consumptionChargeEtb, 250);
    assert.equal(calc.totalAmountEtb, 275);
    assert.equal(calc.snapshot.blocks.length, 3);

    // Issue a bill referencing v1TariffId
    await readingRepo.save([
      readingRepo.create({ deviceId: 'M-RES-1', meterId: 'M-RES-1', totalUsageLiters: 1000, timestamp: new Date('2026-07-31T20:00:00Z') }),
      readingRepo.create({ deviceId: 'M-RES-1', meterId: 'M-RES-1', totalUsageLiters: 8000, timestamp: new Date('2026-08-31T20:00:00Z') }),
    ]);

    const genRes = await invokeApp(app, '/api/admin/billing/generate', {
      method: 'POST',
      token: adminToken,
      body: { customerId: resCustId, periodStart: '2026-08-01', periodEnd: '2026-08-31' },
    });
    assert.equal(genRes.status, 201);
    assert.equal(genRes.json.bill.usageLiters, 7000);
    assert.equal(genRes.json.bill.amountEtb, 275);
    assert.equal(genRes.json.bill.tariffId, v1TariffId);

    // Update tariff pricing -> preserves v1 archived + creates v2, leaving v1 bill untouched!
    const updateRes = await invokeApp(app, `/api/admin/tariffs/${v1TariffId}`, {
      method: 'PATCH',
      token: adminToken,
      body: {
        fixedMonthlyChargeEtb: 40,
        blocks: [{ minLiters: 0, maxLiters: null, ratePerUnitEtb: 6, unitSizeLiters: 100 }],
      },
    });
    assert.equal(updateRes.status, 200);
    assert.equal(updateRes.json.version, 2);
    assert.notEqual(updateRes.json.id, v1TariffId);

    const archivedV1 = await tariffService.findOne(v1TariffId);
    assert.equal(archivedV1.isActive, false);
    assert.equal(archivedV1.fixedMonthlyChargeEtb, 25);

    const existingBill = await billingService.findOne(genRes.json.bill.id);
    assert.equal(existingBill.amountEtb, 275);
    assert.equal(existingBill.tariffSnapshot?.version, 1);
  });

  it('runs automated monthly billing idempotently, estimates missing readings, and handles meter rollover', async () => {
    await tariffService.create({
      name: 'Residential Block',
      customerCategory: 'residential',
      fixedMonthlyChargeEtb: 20,
      effectiveFrom: '2026-01-01',
      blocks: [{ minLiters: 0, maxLiters: null, ratePerUnitEtb: 4, unitSizeLiters: 100 }],
    });
    await tariffService.create({
      name: 'Commercial Block',
      customerCategory: 'commercial',
      fixedMonthlyChargeEtb: 100,
      effectiveFrom: '2026-01-01',
      blocks: [{ minLiters: 0, maxLiters: null, ratePerUnitEtb: 8, unitSizeLiters: 100 }],
    });

    // Historical bill for missingMeterCustId (Sep 2026: 30 days, 3000 L -> 100 L/day)
    await billingService.create({
      customerId: missingMeterCustId,
      customerName: 'Charlie Missing',
      billingPeriod: '2026-09',
      usageLiters: 3000,
      amountEtb: 140,
      status: 'paid',
      periodStart: '2026-09-01',
      periodEnd: '2026-09-30',
      dueDate: '2026-10-05',
    });

    // Readings for residential customer in Oct 2026 (prior closing 10,000 + month end 15,000 -> 5,000 L)
    await readingRepo.save([
      readingRepo.create({ deviceId: 'M-RES-1', meterId: 'M-RES-1', totalUsageLiters: 10000, timestamp: new Date('2026-09-30T18:00:00Z') }),
      readingRepo.create({ deviceId: 'M-RES-1', meterId: 'M-RES-1', totalUsageLiters: 15000, timestamp: new Date('2026-10-31T18:00:00Z') }),
      // Commercial customer: prior 2000, end 4000 -> 2000 L
      readingRepo.create({ deviceId: 'M-COM-1', meterId: 'M-COM-1', totalUsageLiters: 2000, timestamp: new Date('2026-10-01T08:00:00Z') }),
      readingRepo.create({ deviceId: 'M-COM-1', meterId: 'M-COM-1', totalUsageLiters: 4000, timestamp: new Date('2026-10-31T20:00:00Z') }),
    ]);

    const run1 = await invokeApp(app, '/api/admin/billing/run-monthly', {
      method: 'POST',
      token: adminToken,
      body: { periodStart: '2026-10-01', periodEnd: '2026-10-31', graceDays: 5 },
    });
    assert.equal(run1.status, 201);
    assert.equal(run1.json.createdCount, 3);
    assert.equal(run1.json.estimatedCount, 1);
    assert.equal(run1.json.skippedDuplicatesCount, 0);

    // Commercial bill uses commercial tariff: 100 fixed + (2000/100)*8 = 260 ETB
    const comBill = await billingService.findByCustomerAndPeriod(comCustId, '2026-10');
    assert.equal(comBill?.amountEtb, 260);
    assert.equal(comBill?.isEstimated, false);

    // Missing readings customer got an explicitly tagged estimated bill (~31 days * 100 L/day = 3100 L)
    const estBill = await billingService.findByCustomerAndPeriod(missingMeterCustId, '2026-10');
    assert.equal(estBill?.isEstimated, true);
    assert.equal(estBill?.usageLiters, 3100);
    assert.ok(estBill?.estimationReason?.includes('Missing meter readings'));

    // Re-running monthly billing for the same period is completely idempotent!
    const run2 = await invokeApp(app, '/api/admin/billing/run-monthly', {
      method: 'POST',
      token: adminToken,
      body: { periodStart: '2026-10-01', periodEnd: '2026-10-31' },
    });
    assert.equal(run2.json.createdCount, 0);
    assert.equal(run2.json.skippedDuplicatesCount, 3);

    // Meter replacement rollover test: old meter removed at +2500L, new meter ends at 1200L -> 3700L total
    const rolloverRes = await billingService.generateBillForCustomer({
      customerId: resCustId,
      periodStart: '2026-11-01',
      periodEnd: '2026-11-30',
      previousCumulativeLiters: 15000,
      currentCumulativeLiters: 1200, // meter reset!
      replacedMeterRolloverLiters: 2500,
    });
    assert.equal(rolloverRes.bill.usageLiters, 3700);
    assert.equal(rolloverRes.bill.replacedMeterRolloverLiters, 2500);
  });

  it('handles grace period overdue detection, estimated bill reconciliation adjustments, disputes & migration 004', async () => {
    await tariffService.create({
      name: 'Residential Base',
      customerCategory: 'residential',
      fixedMonthlyChargeEtb: 20,
      effectiveFrom: '2026-01-01',
      blocks: [{ minLiters: 0, maxLiters: null, ratePerUnitEtb: 5, unitSizeLiters: 100 }],
    });

    // Generate estimated bill for customer
    const est = await billingService.generateBillForCustomer({
      customerId: resCustId,
      periodStart: '2026-07-01',
      periodEnd: '2026-07-31',
      allowEstimate: true,
      fallbackEstimateLiters: 2000, // 20 + (2000/100)*5 = 120 ETB
      graceDays: 5,
    });
    assert.equal(est.bill.isEstimated, true);
    assert.equal(est.bill.amountEtb, 120);

    // Customer opens dispute on the estimated bill
    const disputeRes = await invokeApp(app, `/api/mobile/bills/${est.bill.id}/disputes`, {
      method: 'POST',
      token: resCustToken,
      body: { reason: 'House was vacant during July; actual meter reading was 800 L' },
    });
    assert.equal(disputeRes.status, 201);
    assert.equal(disputeRes.json.status, 'open');

    // Admin reconciles bill from 2000 L estimate down to actual 800 L -> 20 + (800/100)*5 = 60 ETB
    const adjRes = await invokeApp(app, `/api/admin/billing/${est.bill.id}/adjustments`, {
      method: 'POST',
      token: adminToken,
      body: {
        type: 'reconciliation',
        amountEtb: 60,
        reason: 'Verified physical reading from meter photo',
        actualUsageLiters: 800,
        actualCurrentReading: 1800,
      },
    });
    assert.equal(adjRes.status, 201);
    assert.equal(adjRes.json.bill.amountEtb, 60);
    assert.equal(adjRes.json.bill.isEstimated, false);
    assert.equal(adjRes.json.bill.usageLiters, 800);

    // Admin resolves the dispute — since July 2026 grace period already elapsed, bill moves directly to overdue
    const resolveRes = await invokeApp(app, `/api/admin/disputes/${disputeRes.json.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'resolved', resolutionNotes: 'Reconciled against verified meter reading' },
    });
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.json.status, 'resolved');
    assert.equal((await billingService.findOne(est.bill.id)).status, 'overdue');

    // Dedicated grace-period overdue detection test on a future pending bill
    const futureBill = await billingService.generateBillForCustomer({
      customerId: comCustId,
      periodStart: '2099-01-01',
      periodEnd: '2099-01-31',
      allowEstimate: true,
      fallbackEstimateLiters: 1000,
      graceDays: 5,
    });
    assert.equal(futureBill.bill.status, 'pending');
    assert.equal(await billingService.markOverdueBills(new Date('2099-02-02T00:00:00Z')), 0);
    assert.equal(await billingService.markOverdueBills(new Date('2099-02-10T00:00:00Z')), 1);
    assert.equal((await billingService.findOne(futureBill.bill.id)).status, 'overdue');

    // Scheduler cycle smoke check
    const cycle = await schedulerService.runScheduledCycle(new Date('2026-10-02T01:00:00Z'));
    assert.ok(cycle.monthlySummary);

    // Verify migration 004 supports both PostgreSQL & SQLite
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const m4 = new TariffsBillingAndDisputes1710000004000();
      const created: string[] = [];
      const mockQr: any = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) =>
          !['tariffs', 'tariff_blocks', 'bill_adjustments', 'bill_disputes'].includes(name),
        hasColumn: async () => false,
        createTable: async (t: any) => created.push(t.name),
        dropTable: async () => undefined,
        addColumn: async () => undefined,
        getTable: async (name: string) => ({ name, indices: [] }),
        createIndex: async () => undefined,
      };
      await m4.up(mockQr);
      assert.deepEqual(created, ['tariffs', 'tariff_blocks', 'bill_adjustments', 'bill_disputes']);
    }
  });
});
