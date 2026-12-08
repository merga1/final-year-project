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
import { RoadRoutingService } from '../src/distribution/road-routing.service';
import { WaterSource } from '../src/distribution/water-source.entity';
import { WaterSourceLog } from '../src/distribution/water-source-log.entity';
import { Reservoir } from '../src/distribution/reservoir.entity';
import { ReservoirLevelLog } from '../src/distribution/reservoir-level-log.entity';
import { Pump } from '../src/distribution/pump.entity';
import { PumpMaintenanceLog } from '../src/distribution/pump-maintenance-log.entity';
import { DistributionPipeline } from '../src/distribution/distribution-pipeline.entity';
import { LeakReport } from '../src/distribution/leak-report.entity';
import { Device } from '../src/devices/device.entity';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { Customer } from '../src/customers/customer.entity';
import { Alert } from '../src/alerts/alert.entity';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { Technician } from '../src/technicians/technician.entity';
import { GisController } from '../src/gis/gis.controller';
import { GisService } from '../src/gis/gis.service';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuditService } from '../src/audit/audit.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { RoadRoutedPipelinesAndLaterals1710000015000 } from '../src/database/migrations/1710000015000-RoadRoutedPipelinesAndLaterals';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Road-Following Distribution Mains & House Service Laterals Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let roadRouting: RoadRoutingService;

  const sourceRepo = new InMemoryRepository<WaterSource>({ defaults: { status: 'operational' } });
  const sourceLogRepo = new InMemoryRepository<WaterSourceLog>();
  const reservoirRepo = new InMemoryRepository<Reservoir>({ defaults: { status: 'operational', currentLevelLiters: 0, lowThresholdPct: 20, overflowThresholdPct: 95 } });
  const levelLogRepo = new InMemoryRepository<ReservoirLevelLog>();
  const pumpRepo = new InMemoryRepository<Pump>({ defaults: { status: 'standby' } });
  const pumpMaintRepo = new InMemoryRepository<PumpMaintenanceLog>();
  const pipelineRepo = new InMemoryRepository<DistributionPipeline>({ defaults: { status: 'operational', pipelineTier: 'main', routedOnRoad: false } });
  const leakRepo = new InMemoryRepository<LeakReport>({ defaults: { status: 'reported', severity: 'medium' } });
  const deviceRepo = new InMemoryRepository<Device>({ defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 92, zone: 'Zone A' } });
  const readingRepo = new InMemoryRepository<DeviceReading>({ defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.5 } });
  const customerRepo = new InMemoryRepository<Customer>({ defaults: { role: 'customer', accountStatus: 'active' }, hiddenFields: ['passwordHash'] });
  const alertRepo = new InMemoryRepository<Alert>({ defaults: { acknowledged: false, severity: 'warning' } });
  const ticketRepo = new InMemoryRepository<SupportTicket>({ defaults: { status: 'pending', priority: 'Medium' } });
  const technicianRepo = new InMemoryRepository<Technician>({ defaults: { accountStatus: 'active', status: 'on_duty' }, hiddenFields: ['passwordHash'] });

  let adminToken: string;

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [DistributionController, GisController],
      providers: [
        DistributionService,
        RoadRoutingService,
        GisService,
        JwtStrategy,
        { provide: getRepositoryToken(WaterSource), useValue: sourceRepo },
        { provide: getRepositoryToken(WaterSourceLog), useValue: sourceLogRepo },
        { provide: getRepositoryToken(Reservoir), useValue: reservoirRepo },
        { provide: getRepositoryToken(ReservoirLevelLog), useValue: levelLogRepo },
        { provide: getRepositoryToken(Pump), useValue: pumpRepo },
        { provide: getRepositoryToken(PumpMaintenanceLog), useValue: pumpMaintRepo },
        { provide: getRepositoryToken(DistributionPipeline), useValue: pipelineRepo },
        { provide: getRepositoryToken(LeakReport), useValue: leakRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: getRepositoryToken(Technician), useValue: technicianRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-pipe'
                ? { id: 'admin-pipe', name: 'Ops Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : null,
          },
        },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AuditService, useValue: { record: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    roadRouting = moduleRef.get(RoadRoutingService);
    adminToken = jwtService.sign({ sub: 'admin-pipe', role: 'admin', email: 'admin@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    sourceRepo.clear();
    reservoirRepo.clear();
    pumpRepo.clear();
    pipelineRepo.clear();
    deviceRepo.clear();
    roadRouting.setFetchFn(null);

    await reservoirRepo.save(
      reservoirRepo.create({
        id: 'res-1',
        name: 'Kazanchis Tank',
        operationalZone: 'Zone A',
        latitude: 9.0205,
        longitude: 38.7602,
        maxCapacityLiters: 500000,
        currentLevelLiters: 400000,
      }),
    );

    await deviceRepo.save([
      deviceRepo.create({
        id: 'dev-house-1',
        meterId: 'M-HOUSE-1',
        zone: 'Zone A',
        latitude: 9.0192,
        longitude: 38.7525,
      }),
      deviceRepo.create({
        id: 'dev-house-2',
        meterId: 'M-HOUSE-2',
        zone: 'Zone A',
        latitude: 9.0245,
        longitude: 38.7591,
      }),
    ]);

    // Legacy cross-house straight line to ensure replaceAll clears it when auto-routing runs
    await pipelineRepo.save(
      pipelineRepo.create({
        id: 'legacy-diag',
        code: 'PIPE-OLD-DIAG',
        name: 'Legacy Straight Line',
        pipelineTier: 'main',
        operationalZone: 'Zone A',
        pathCoordinates: [[9.035, 38.79], [9.016, 38.772]],
        routedOnRoad: false,
      }),
    );
  });

  it('connects all plotted devices via OSRM road-following mains and short off-road house service laterals', async () => {
    // Mock OSRM /nearest and /route endpoints returning realistic street points & corners
    roadRouting.setFetchFn(async (url: string) => {
      if (url.includes('/nearest/v1/driving/')) {
        const coordsPart = url.split('/driving/')[1].split('?')[0];
        const [lngStr, latStr] = coordsPart.split(',').map(Number);
        // Shift slightly onto the adjacent street centerline
        return {
          ok: true,
          json: async () => ({
            code: 'Ok',
            waypoints: [{ name: 'Menelik II Ave', location: [lngStr - 0.0003, latStr + 0.0002] }],
          }),
        };
      }
      if (url.includes('/route/v1/driving/')) {
        const pairPart = url.split('/driving/')[1].split('?')[0];
        const [aRaw, bRaw] = pairPart.split(';');
        const [lng1, lat1] = aRaw.split(',').map(Number);
        const [lng2, lat2] = bRaw.split(',').map(Number);
        // Return a 3-point L-shaped street corner path (never a straight diagonal cross-house line)
        return {
          ok: true,
          json: async () => ({
            code: 'Ok',
            routes: [
              {
                distance: 840,
                geometry: {
                  type: 'LineString',
                  coordinates: [
                    [lng1, lat1],
                    [lng1, lat2],
                    [lng2, lat2],
                  ],
                },
              },
            ],
          }),
        };
      }
      return { ok: false, json: async () => ({}) };
    });

    const autoRes = await invokeApp(app, '/api/admin/distribution/pipelines/auto-route', {
      method: 'POST',
      token: adminToken,
      body: { replaceAll: true },
    });
    assert.equal(autoRes.status, 201);
    assert.equal(autoRes.json.synced, true);
    assert.equal(autoRes.json.mainCount, 2); // reservoir -> house1 -> house2 along roads
    assert.equal(autoRes.json.lateralCount, 2); // 2 off-road laterals connecting M-HOUSE-1 and M-HOUSE-2

    const gisRes = await invokeApp(app, '/api/admin/gis/overview', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(gisRes.status, 200);
    const pipes = gisRes.json.pipelines as any[];
    assert.equal(pipes.length, 4);
    assert.equal(pipes.some((p) => p.code === 'PIPE-OLD-DIAG'), false);

    const mains = pipes.filter((p) => p.pipelineTier !== 'service_lateral');
    const laterals = pipes.filter((p) => p.pipelineTier === 'service_lateral');
    assert.equal(mains.length, 2);
    assert.equal(laterals.length, 2);

    // Every main follows street corners (>= 3 points) and stays on-road
    for (const m of mains) {
      assert.equal(m.routedOnRoad, true);
      assert.ok(m.pathCoordinates.length >= 3);
    }

    // Every lateral branches off the snapped roadAnchorPoint straight to the house meter ONLY
    const lat1 = laterals.find((l) => l.connectedMeterId === 'M-HOUSE-1');
    assert.ok(lat1);
    assert.deepEqual(lat1.pathCoordinates[1], [9.0192, 38.7525]);
    assert.deepEqual(lat1.roadAnchorPoint, lat1.pathCoordinates[0]);
    assert.equal(lat1.routedOnRoad, true);
  });

  it('signals needsBrowserOsrm when server cannot reach OSRM and persists browser-routed segments cleanly via sync-network', async () => {
    roadRouting.setFetchFn(async () => ({ ok: false, json: async () => ({}) }));

    const fallbackRes = await invokeApp(app, '/api/admin/distribution/pipelines/auto-route', {
      method: 'POST',
      token: adminToken,
      body: { replaceAll: true },
    });
    assert.equal(fallbackRes.status, 201);
    assert.equal(fallbackRes.json.synced, false);
    assert.equal(fallbackRes.json.needsBrowserOsrm, true);
    assert.equal(fallbackRes.json.nodes.length, 3); // 1 reservoir + 2 devices

    const syncRes = await invokeApp(app, '/api/admin/distribution/pipelines/sync-network', {
      method: 'POST',
      token: adminToken,
      body: {
        replaceAll: true,
        segments: [
          {
            code: 'AUTO-MAIN-001',
            name: 'Road Main (Cameroon St)',
            pipelineTier: 'main',
            operationalZone: 'Zone A',
            material: 'DI',
            diameterMm: 300,
            lengthMeters: 620,
            pathCoordinates: [[9.0205, 38.7600], [9.0205, 38.7522], [9.0194, 38.7522]],
            connectedMeterId: null,
            connectedDeviceId: null,
            roadAnchorPoint: null,
            routedOnRoad: true,
          },
          {
            code: 'LAT-M-HOUSE-1-1',
            name: 'Service Connection -> M-HOUSE-1',
            pipelineTier: 'service_lateral',
            operationalZone: 'Zone A',
            material: 'HDPE',
            diameterMm: 25,
            lengthMeters: 35,
            pathCoordinates: [[9.0194, 38.7522], [9.0192, 38.7525]],
            connectedMeterId: 'M-HOUSE-1',
            connectedDeviceId: 'dev-house-1',
            roadAnchorPoint: [9.0194, 38.7522],
            routedOnRoad: true,
          },
        ],
      },
    });
    assert.equal(syncRes.status, 201);
    assert.equal(syncRes.json.mainCount, 1);
    assert.equal(syncRes.json.lateralCount, 1);
  });

  it('executes migration 015 safely across PostgreSQL and SQLite schemas', async () => {
    const mig = new RoadRoutedPipelinesAndLaterals1710000015000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const addedCols: string[] = [];
      const createdIndexes: string[] = [];
      await mig.up({
        connection: { options: { type: dbType } },
        hasTable: async () => true,
        hasColumn: async () => false,
        getTable: async () => ({ indices: [] }),
        addColumn: async (tbl: string, col: any) => {
          addedCols.push(`${tbl}.${col.name}`);
        },
        createIndex: async (_tbl: string, idx: any) => {
          createdIndexes.push(idx.name);
        },
      } as any);
      assert.ok(addedCols.includes('distribution_pipelines.pipelineTier'));
      assert.ok(addedCols.includes('distribution_pipelines.connectedMeterId'));
      assert.ok(addedCols.includes('distribution_pipelines.roadAnchorPoint'));
      assert.ok(createdIndexes.includes('IDX_pipelines_tier'));
    }
  });
});
