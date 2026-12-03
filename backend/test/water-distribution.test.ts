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
import { DistributionController } from '../src/distribution/distribution.controller';
import { DistributionService } from '../src/distribution/distribution.service';
import { WaterSource } from '../src/distribution/water-source.entity';
import { WaterSourceLog } from '../src/distribution/water-source-log.entity';
import { Reservoir } from '../src/distribution/reservoir.entity';
import { ReservoirLevelLog } from '../src/distribution/reservoir-level-log.entity';
import { Pump } from '../src/distribution/pump.entity';
import { PumpMaintenanceLog } from '../src/distribution/pump-maintenance-log.entity';
import { DistributionPipeline } from '../src/distribution/distribution-pipeline.entity';
import { LeakReport } from '../src/distribution/leak-report.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { WaterDistribution1710000012000 } from '../src/database/migrations/1710000012000-WaterDistribution';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 3 Task 3.1 Water Distribution Management Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const sourceRepo = new InMemoryRepository<WaterSource>({ defaults: { status: 'operational', sourceType: 'other' } });
  const sourceLogRepo = new InMemoryRepository<WaterSourceLog>({ defaults: { entryMode: 'manual' } });
  const reservoirRepo = new InMemoryRepository<Reservoir>({
    defaults: { status: 'operational', lowThresholdPct: 20, overflowThresholdPct: 95, currentLevelLiters: 0 },
  });
  const levelLogRepo = new InMemoryRepository<ReservoirLevelLog>({ defaults: { entryMode: 'manual' } });
  const pumpRepo = new InMemoryRepository<Pump>({ defaults: { status: 'standby', pumpType: 'other' } });
  const pumpMaintRepo = new InMemoryRepository<PumpMaintenanceLog>({});
  const pipelineRepo = new InMemoryRepository<DistributionPipeline>({ defaults: { status: 'operational' } });
  const leakRepo = new InMemoryRepository<LeakReport>({ defaults: { status: 'reported', severity: 'medium' } });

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
      controllers: [DistributionController],
      providers: [
        DistributionService,
        JwtStrategy,
        { provide: getRepositoryToken(WaterSource), useValue: sourceRepo },
        { provide: getRepositoryToken(WaterSourceLog), useValue: sourceLogRepo },
        { provide: getRepositoryToken(Reservoir), useValue: reservoirRepo },
        { provide: getRepositoryToken(ReservoirLevelLog), useValue: levelLogRepo },
        { provide: getRepositoryToken(Pump), useValue: pumpRepo },
        { provide: getRepositoryToken(PumpMaintenanceLog), useValue: pumpMaintRepo },
        { provide: getRepositoryToken(DistributionPipeline), useValue: pipelineRepo },
        { provide: getRepositoryToken(LeakReport), useValue: leakRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-dist'
                ? { id: 'admin-dist', name: 'Dist Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-dist-1', name: 'Customer', email: 'c@test.local', role: 'customer', accountStatus: 'active' },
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
    adminToken = jwtService.sign({ sub: 'admin-dist', role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({ sub: 'cust-dist-1', role: 'customer', email: 'c@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(() => {
    sourceRepo.clear();
    sourceLogRepo.clear();
    reservoirRepo.clear();
    levelLogRepo.clear();
    pumpRepo.clear();
    pumpMaintRepo.clear();
    pipelineRepo.clear();
    leakRepo.clear();
  });

  it('requires admin role for distribution endpoints', async () => {
    const unauth = await invokeApp(app, '/api/admin/distribution/overview', { method: 'GET' });
    assert.equal(unauth.status, 401);

    const cust = await invokeApp(app, '/api/admin/distribution/overview', {
      method: 'GET',
      token: customerToken,
    });
    assert.equal(cust.status, 403);
  });

  it('creates sources, volume logs, reservoirs with low/overflow alerts, pumps, pipelines, and leaks', async () => {
    const sourceRes = await invokeApp(app, '/api/admin/distribution/sources', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Test Treatment Plant',
        sourceType: 'treatment_plant',
        operationalZone: 'Zone A',
        latitude: 9.03,
        longitude: 38.78,
        designCapacityLitersPerDay: 50_000_000,
      },
    });
    assert.equal(sourceRes.status, 201);
    assert.equal(sourceRes.json.name, 'Test Treatment Plant');
    const sourceId = sourceRes.json.id;

    const logRes = await invokeApp(app, `/api/admin/distribution/sources/${sourceId}/logs`, {
      method: 'POST',
      token: adminToken,
      body: {
        volumeSuppliedLiters: 1_000_000,
        periodStart: '2026-03-01T00:00:00.000Z',
        periodEnd: '2026-03-02T00:00:00.000Z',
        entryMode: 'manual',
      },
    });
    assert.equal(logRes.status, 201);
    assert.equal(logRes.json.volumeSuppliedLiters, 1_000_000);

    const tankRes = await invokeApp(app, '/api/admin/distribution/reservoirs', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Test Tank',
        operationalZone: 'Zone A',
        latitude: 9.02,
        longitude: 38.77,
        maxCapacityLiters: 1_000_000,
        currentLevelLiters: 500_000,
      },
    });
    assert.equal(tankRes.status, 201);
    assert.equal(tankRes.json.status, 'operational');
    const tankId = tankRes.json.id;

    const lowRes = await invokeApp(app, `/api/admin/distribution/reservoirs/${tankId}/levels`, {
      method: 'POST',
      token: adminToken,
      body: { levelLiters: 100_000, entryMode: 'manual' },
    });
    assert.equal(lowRes.status, 201);
    assert.equal(lowRes.json.reservoir.status, 'low');
    assert.equal(lowRes.json.alert.type, 'RESERVOIR_LOW');

    const overflowRes = await invokeApp(app, `/api/admin/distribution/reservoirs/${tankId}/levels`, {
      method: 'POST',
      token: adminToken,
      body: { levelLiters: 980_000, entryMode: 'manual' },
    });
    assert.equal(overflowRes.status, 201);
    assert.equal(overflowRes.json.reservoir.status, 'overflow');
    assert.equal(overflowRes.json.alert.type, 'RESERVOIR_OVERFLOW');

    const pumpRes = await invokeApp(app, '/api/admin/distribution/pumps', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Booster-1',
        pumpType: 'booster',
        operationalZone: 'Zone A',
        latitude: 9.021,
        longitude: 38.771,
        status: 'running',
        ratedFlowLpm: 2000,
      },
    });
    assert.equal(pumpRes.status, 201);
    const pumpId = pumpRes.json.id;

    const maintRes = await invokeApp(app, `/api/admin/distribution/pumps/${pumpId}/maintenance`, {
      method: 'POST',
      token: adminToken,
      body: {
        maintenanceType: 'seal_replace',
        description: 'Replaced mechanical seal',
        costEtb: 4200,
        setStatus: 'maintenance',
      },
    });
    assert.equal(maintRes.status, 201);
    assert.equal(maintRes.json.pump.status, 'maintenance');

    const pipeRes = await invokeApp(app, '/api/admin/distribution/pipelines', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Trunk A',
        code: 'PIPE-T-01',
        operationalZone: 'Zone A',
        diameterMm: 300,
        pathCoordinates: [
          [9.03, 38.78],
          [9.02, 38.77],
          [9.01, 38.76],
        ],
      },
    });
    assert.equal(pipeRes.status, 201);
    assert.equal(pipeRes.json.code, 'PIPE-T-01');
    const pipeId = pipeRes.json.id;

    const leakRes = await invokeApp(app, '/api/admin/distribution/leaks', {
      method: 'POST',
      token: adminToken,
      body: {
        pipelineId: pipeId,
        operationalZone: 'Zone A',
        latitude: 9.025,
        longitude: 38.775,
        severity: 'high',
        estimatedLossLitersPerHour: 900,
        description: 'Roadside wet patch',
      },
    });
    assert.equal(leakRes.status, 201);
    assert.equal(leakRes.json.status, 'reported');

    const pipeAfter = await invokeApp(app, `/api/admin/distribution/pipelines/${pipeId}`, {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(pipeAfter.status, 200);
    assert.equal(pipeAfter.json.status, 'leaking');

    const overview = await invokeApp(app, '/api/admin/distribution/overview', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(overview.status, 200);
    assert.equal(overview.json.sources, 1);
    assert.equal(overview.json.reservoirs, 1);
    assert.equal(overview.json.pumps, 1);
    assert.equal(overview.json.pipelines, 1);
    assert.ok(overview.json.openLeaks >= 1);

    const layers = await moduleRefGetLayers();
    assert.equal(layers.reservoirs.length, 1);
    assert.equal(layers.pipelines.length, 1);
    assert.equal(layers.leaks.length, 1);
  });

  async function moduleRefGetLayers() {
    const service = app.get(DistributionService);
    return service.getGisLayers('Zone A');
  }

  it('migration 012 creates distribution tables for Postgres and SQLite', async () => {
    const expected = [
      'water_sources',
      'water_source_logs',
      'reservoirs',
      'reservoir_level_logs',
      'pumps',
      'pump_maintenance_logs',
      'distribution_pipelines',
      'leak_reports',
    ];
    const mig = new WaterDistribution1710000012000();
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
      assert.deepEqual(created, expected);

      // Second pass is idempotent (tables already exist)
      const createdAgain: string[] = [];
      qr.createTable = async (tbl: any) => {
        createdAgain.push(tbl.name);
      };
      await mig.up(qr);
      assert.deepEqual(createdAgain, []);

      await mig.down(qr);
      for (const table of expected) {
        assert.equal(existing.has(table), false);
      }
    }
  });
});
