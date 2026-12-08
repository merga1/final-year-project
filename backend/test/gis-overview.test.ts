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
import { GisController } from '../src/gis/gis.controller';
import { GisService } from '../src/gis/gis.service';
import { Device } from '../src/devices/device.entity';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { Customer } from '../src/customers/customer.entity';
import { Alert } from '../src/alerts/alert.entity';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { Technician } from '../src/technicians/technician.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 2 Task 2.1 GIS Map Overview Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const deviceRepo = new InMemoryRepository<Device>({
    defaults: { connectivity: 'ONLINE', valveState: 'OPEN', batteryPercent: 90, zone: 'Zone A' },
  });
  const readingRepo = new InMemoryRepository<DeviceReading>({
    defaults: { flowRateLpm: 0, totalUsageLiters: 0, turbidityNtu: 0.4 },
  });
  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential' },
    hiddenFields: ['passwordHash'],
  });
  const alertRepo = new InMemoryRepository<Alert>({
    defaults: { acknowledged: false, severity: 'warning' },
  });
  const ticketRepo = new InMemoryRepository<SupportTicket>({
    defaults: { status: 'pending', priority: 'Medium' },
  });
  const technicianRepo = new InMemoryRepository<Technician>({
    defaults: { accountStatus: 'active', status: 'on_duty' },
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
      controllers: [GisController],
      providers: [
        GisService,
        JwtStrategy,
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
              id === 'admin-gis'
                ? { id: 'admin-gis', name: 'GIS Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-gis-1', name: 'Customer One', email: 'c1@test.local', role: 'customer', accountStatus: 'active' },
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
    adminToken = jwtService.sign({ sub: 'admin-gis', role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({ sub: 'cust-gis-1', role: 'customer', email: 'c1@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    deviceRepo.clear();
    readingRepo.clear();
    customerRepo.clear();
    alertRepo.clear();
    ticketRepo.clear();
    technicianRepo.clear();

    await customerRepo.save([
      customerRepo.create({ id: 'cust-gis-1', name: 'Hana Alemu', email: 'c1@test.local', address: 'Bole Subcity', meterId: 'M-GIS-1', zone: 'Zone A' }),
      customerRepo.create({ id: 'cust-gis-2', name: 'Biniyam T', email: 'c2@test.local', address: 'Kirkos', meterId: 'M-GIS-2', zone: 'Zone B' }),
    ]);

    await technicianRepo.save(
      technicianRepo.create({ id: 'tech-gis-1', name: 'Abebe K', email: 'abebe@tech.local', phone: '+251911000111', zone: 'Zone A', status: 'on_duty' }),
    );

    await deviceRepo.save([
      deviceRepo.create({
        id: 'd-gis-1',
        meterId: 'M-GIS-1',
        customerId: 'cust-gis-1',
        zone: 'Zone A',
        connectivity: 'ONLINE',
        valveState: 'OPEN',
        batteryPercent: 91,
        latitude: 9.019,
        longitude: 38.752,
      }),
      deviceRepo.create({
        id: 'd-gis-2',
        meterId: 'M-GIS-2',
        customerId: 'cust-gis-2',
        zone: 'Zone B',
        connectivity: 'WARNING',
        valveState: 'CLOSED',
        batteryPercent: 44,
        latitude: 9.035,
        longitude: 38.785,
      }),
      deviceRepo.create({
        id: 'd-gis-unplotted',
        meterId: 'M-GIS-3',
        zone: 'Zone C',
        connectivity: 'OFFLINE',
        valveState: 'OPEN',
        latitude: null,
        longitude: null,
      }),
    ]);

    await readingRepo.save(
      readingRepo.create({
        id: 'r-gis-1',
        deviceId: 'd-gis-1',
        meterId: 'M-GIS-1',
        flowRateLpm: 8.5,
        totalUsageLiters: 2150,
        turbidityNtu: 0.6,
        timestamp: new Date(),
      }),
    );

    await alertRepo.save([
      alertRepo.create({
        id: 'al-gis-1',
        deviceId: 'd-gis-2',
        meterId: 'M-GIS-2',
        type: 'WATER_QUALITY',
        severity: 'critical',
        message: 'Turbidity spike detected',
        acknowledged: false,
      }),
      alertRepo.create({
        id: 'al-gis-ack',
        deviceId: 'd-gis-1',
        meterId: 'M-GIS-1',
        type: 'LOW_BATTERY',
        severity: 'warning',
        message: 'Already acknowledged',
        acknowledged: true,
      }),
    ]);

    await ticketRepo.save(
      ticketRepo.create({
        id: 't-gis-1',
        customerId: 'cust-gis-1',
        customerName: 'Hana Alemu',
        deviceId: 'M-GIS-1',
        technicianId: 'tech-gis-1',
        technicianName: 'Abebe K',
        type: 'MAINTENANCE',
        status: 'in_progress',
      }),
    );
  });

  it('requires admin role and returns plotted meters, alerts, technicians, stats, and zone filters', async () => {
    const unauth = await invokeApp(app, '/api/admin/gis/overview', { method: 'GET' });
    assert.equal(unauth.status, 401);

    const cust = await invokeApp(app, '/api/admin/gis/overview', { method: 'GET', token: customerToken });
    assert.equal(cust.status, 403);

    const res = await invokeApp(app, '/api/admin/gis/overview', { method: 'GET', token: adminToken });
    assert.equal(res.status, 200);
    assert.equal(res.json.stats.totalDevices, 3);
    assert.equal(res.json.stats.plottedDevices, 2);
    assert.equal(res.json.stats.unplottedDevices, 1);
    assert.equal(res.json.stats.unacknowledgedAlerts, 1);
    assert.equal(res.json.stats.activeTechnicians, 1);
    assert.deepEqual(res.json.zones, ['Zone A', 'Zone B', 'Zone C']);
    assert.equal(res.json.devices[0].latestReading.flowRateLpm, 8.5);
    assert.equal(res.json.alerts[0].meterId, 'M-GIS-2');
    assert.equal(res.json.technicians[0].targetMeterId, 'M-GIS-1');
  });

  it('supports zone, connectivity, onlyAlerts, and bbox query filtering', async () => {
    const zoneRes = await invokeApp(app, '/api/admin/gis/overview?zone=Zone%20B', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(zoneRes.status, 200);
    assert.equal(zoneRes.json.devices.length, 1);
    assert.equal(zoneRes.json.devices[0].meterId, 'M-GIS-2');
    assert.equal(zoneRes.json.alerts.length, 1);
    assert.equal(zoneRes.json.technicians.length, 0);

    const alertOnlyRes = await invokeApp(app, '/api/admin/gis/overview?onlyAlerts=true', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(alertOnlyRes.status, 200);
    assert.equal(alertOnlyRes.json.devices.length, 1);
    assert.equal(alertOnlyRes.json.devices[0].meterId, 'M-GIS-2');

    const bboxRes = await invokeApp(app, '/api/admin/gis/overview?bbox=9.01,38.74,9.025,38.76', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(bboxRes.status, 200);
    assert.equal(bboxRes.json.devices.length, 1);
    assert.equal(bboxRes.json.devices[0].meterId, 'M-GIS-1');

    const badBbox = await invokeApp(app, '/api/admin/gis/overview?bbox=invalid', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(badBbox.status, 400);
  });

  it('degrades gracefully when distribution layers throw a schema or query error', async () => {
    const throwingService = new GisService(
      deviceRepo as any,
      readingRepo as any,
      customerRepo as any,
      alertRepo as any,
      ticketRepo as any,
      technicianRepo as any,
      {
        getGisLayers: async () => {
          throw new Error('column "pipelineTier" does not exist');
        },
      } as any,
    );

    const overview = await throwingService.getOverview();
    assert.equal(overview.stats.totalDevices, 3);
    assert.equal(overview.stats.plottedDevices, 2);
    assert.deepEqual(overview.pipelines, []);
    assert.deepEqual(overview.sources, []);
  });
});
