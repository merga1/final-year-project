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
import { NrwController } from '../src/nrw/nrw.controller';
import { NrwService } from '../src/nrw/nrw.service';
import { NrwReport } from '../src/nrw/nrw-report.entity';
import { calculateWaterBalance } from '../src/nrw/nrw-formula';
import { WaterSource } from '../src/distribution/water-source.entity';
import { WaterSourceLog } from '../src/distribution/water-source-log.entity';
import { LeakReport } from '../src/distribution/leak-report.entity';
import { Bill } from '../src/billing/bill.entity';
import { Customer } from '../src/customers/customer.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { NrwReports1710000013000 } from '../src/database/migrations/1710000013000-NrwReports';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 3 Task 3.2 NRW Analytics Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const reportRepo = new InMemoryRepository<NrwReport>({});
  const sourceRepo = new InMemoryRepository<WaterSource>({ defaults: { status: 'operational' } });
  const sourceLogRepo = new InMemoryRepository<WaterSourceLog>({ defaults: { entryMode: 'manual' } });
  const leakRepo = new InMemoryRepository<LeakReport>({ defaults: { status: 'reported', severity: 'medium' } });
  const billRepo = new InMemoryRepository<Bill>({ defaults: { status: 'pending', usageLiters: 0 } });
  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential' },
    hiddenFields: ['passwordHash'],
  });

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
      controllers: [NrwController],
      providers: [
        NrwService,
        JwtStrategy,
        { provide: getRepositoryToken(NrwReport), useValue: reportRepo },
        { provide: getRepositoryToken(WaterSource), useValue: sourceRepo },
        { provide: getRepositoryToken(WaterSourceLog), useValue: sourceLogRepo },
        { provide: getRepositoryToken(LeakReport), useValue: leakRepo },
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-nrw'
                ? { id: 'admin-nrw', name: 'NRW Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-nrw-1', name: 'Customer', email: 'c@test.local', role: 'customer', accountStatus: 'active' },
          },
        },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    adminToken = jwtService.sign({ sub: 'admin-nrw', role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({ sub: 'cust-nrw-1', role: 'customer', email: 'c@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(() => {
    reportRepo.clear();
    sourceRepo.clear();
    sourceLogRepo.clear();
    leakRepo.clear();
    billRepo.clear();
    customerRepo.clear();
  });

  it('keeps backend and documented IWA formulas consistent', () => {
    const result = calculateWaterBalance({
      systemInputLiters: 1_000_000,
      billedAuthorizedLiters: 700_000,
      unbilledAuthorizedLiters: 50_000,
      physicalLossesEstimateLiters: 120_000,
    });
    assert.equal(result.nrwLiters, 300_000);
    assert.equal(result.nrwPercentage, 30);
    assert.equal(result.authorizedConsumptionLiters, 750_000);
    assert.equal(result.waterLossesLiters, 250_000);
    assert.equal(result.physicalLossesLiters, 120_000);
    assert.equal(result.apparentLossesLiters, 130_000);
  });

  it('requires admin role and calculates/persists NRW reports with zone hotspots', async () => {
    const denied = await invokeApp(app, '/api/admin/nrw/reports', {
      method: 'GET',
      token: customerToken,
    });
    assert.equal(denied.status, 403);

    await sourceRepo.save(
      sourceRepo.create({
        id: 'src-1',
        name: 'Plant A',
        operationalZone: 'Zone A',
        sourceType: 'treatment_plant',
        status: 'operational',
      }),
    );
    await sourceLogRepo.save(
      sourceLogRepo.create({
        sourceId: 'src-1',
        volumeSuppliedLiters: 1_000_000,
        periodStart: new Date('2026-03-01T00:00:00Z'),
        periodEnd: new Date('2026-03-31T23:59:59Z'),
      }),
    );
    await customerRepo.save(
      customerRepo.create({ id: 'cust-a', name: 'A', email: 'a@test.local', zone: 'Zone A' }),
    );
    await billRepo.save(
      billRepo.create({
        customerId: 'cust-a',
        billingPeriod: '2026-03',
        usageLiters: 720_000,
        status: 'pending',
      }),
    );
    await leakRepo.save(
      leakRepo.create({
        operationalZone: 'Zone A',
        latitude: 9.02,
        longitude: 38.77,
        severity: 'high',
        estimatedLossLitersPerHour: 100,
        status: 'reported',
        reportedAt: new Date('2026-03-01T00:00:00Z'),
      }),
    );

    const calc = await invokeApp(app, '/api/admin/nrw/calculate', {
      method: 'POST',
      token: adminToken,
      body: {
        periodType: 'monthly',
        periodKey: '2026-03',
        unbilledAuthorizedLiters: 10_000,
        includeZoneBreakdown: true,
      },
    });
    assert.equal(calc.status, 201);
    assert.ok(calc.json.report);
    assert.equal(calc.json.report.periodKey, '2026-03');
    assert.equal(calc.json.report.systemInputLiters, 1_000_000);
    assert.equal(calc.json.report.billedAuthorizedLiters, 720_000);
    assert.equal(calc.json.report.nrwLiters, 280_000);
    assert.equal(calc.json.report.nrwPercentage, 28);
    assert.ok(calc.json.zoneReports.length >= 1);

    const preview = await invokeApp(app, '/api/admin/nrw/preview', {
      method: 'POST',
      token: adminToken,
      body: {
        systemInputLiters: 1_000_000,
        billedAuthorizedLiters: 720_000,
        unbilledAuthorizedLiters: 10_000,
        physicalLossesEstimateLiters: calc.json.report.physicalLossesLiters,
      },
    });
    assert.equal(preview.status, 201);
    assert.equal(preview.json.nrwPercentage, calc.json.report.nrwPercentage);

    const trends = await invokeApp(app, '/api/admin/nrw/trends?periodType=monthly', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(trends.status, 200);
    assert.ok(trends.json.points.length >= 1);

    const hotspots = await invokeApp(app, '/api/admin/nrw/hotspots?periodKey=2026-03', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(hotspots.status, 200);
    assert.ok(hotspots.json.hotspots.length >= 1);
    assert.equal(hotspots.json.hotspots[0].operationalZone, 'Zone A');
  });

  it('migration 013 creates nrw_reports for Postgres and SQLite', async () => {
    const mig = new NrwReports1710000013000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const created: string[] = [];
      const existing = new Set<string>();
      const qr = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => existing.has(name),
        getTable: async (name: string) =>
          existing.has(name) ? { name, indices: [] } : undefined,
        createTable: async (tbl: any) => {
          created.push(tbl.name);
          existing.add(tbl.name);
        },
        createIndex: async () => undefined,
        dropTable: async (name: string) => {
          existing.delete(name);
        },
      } as any;

      await mig.up(qr);
      assert.deepEqual(created, ['nrw_reports']);
      await mig.up(qr);
      await mig.down(qr);
      assert.equal(existing.has('nrw_reports'), false);
    }
  });
});
