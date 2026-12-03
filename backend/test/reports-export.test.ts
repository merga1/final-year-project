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
import { ReportsController } from '../src/reports/reports.controller';
import { ReportsService } from '../src/reports/reports.service';
import { Bill } from '../src/billing/bill.entity';
import { Payment } from '../src/payments/payment.entity';
import { Device } from '../src/devices/device.entity';
import { Alert } from '../src/alerts/alert.entity';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { DeviceReading } from '../src/readings/device-reading.entity';
import { NrwReport } from '../src/nrw/nrw-report.entity';
import { LeakReport } from '../src/distribution/leak-report.entity';
import { Technician } from '../src/technicians/technician.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 3 Task 3.4 Executive Reports & Export Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const billRepo = new InMemoryRepository<Bill>({ defaults: { status: 'pending', usageLiters: 0, amountEtb: 0 } });
  const paymentRepo = new InMemoryRepository<Payment>({ defaults: { status: 'pending', amount: 0 } });
  const deviceRepo = new InMemoryRepository<Device>({ defaults: { connectivity: 'ONLINE', valveState: 'OPEN' } });
  const alertRepo = new InMemoryRepository<Alert>({ defaults: { acknowledged: false, severity: 'warning' } });
  const ticketRepo = new InMemoryRepository<SupportTicket>({ defaults: { status: 'pending' } });
  const readingRepo = new InMemoryRepository<DeviceReading>({ defaults: { turbidityNtu: 0.5 } });
  const nrwRepo = new InMemoryRepository<NrwReport>({});
  const leakRepo = new InMemoryRepository<LeakReport>({ defaults: { status: 'reported', severity: 'medium' } });
  const techRepo = new InMemoryRepository<Technician>({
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
      controllers: [ReportsController],
      providers: [
        ReportsService,
        JwtStrategy,
        { provide: getRepositoryToken(Bill), useValue: billRepo },
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(Alert), useValue: alertRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: getRepositoryToken(DeviceReading), useValue: readingRepo },
        { provide: getRepositoryToken(NrwReport), useValue: nrwRepo },
        { provide: getRepositoryToken(LeakReport), useValue: leakRepo },
        { provide: getRepositoryToken(Technician), useValue: techRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === 'admin-rep'
                ? { id: 'admin-rep', name: 'Reports Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : { id: 'cust-rep-1', name: 'Customer', email: 'c@test.local', role: 'customer', accountStatus: 'active' },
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
    adminToken = jwtService.sign({ sub: 'admin-rep', role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({ sub: 'cust-rep-1', role: 'customer', email: 'c@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(() => {
    billRepo.clear();
    paymentRepo.clear();
    deviceRepo.clear();
    alertRepo.clear();
    ticketRepo.clear();
    readingRepo.clear();
    nrwRepo.clear();
    leakRepo.clear();
    techRepo.clear();
  });

  it('requires admin and returns executive KPIs', async () => {
    await deviceRepo.save(deviceRepo.create({ meterId: 'M1', connectivity: 'ONLINE' }));
    await deviceRepo.save(deviceRepo.create({ meterId: 'M2', connectivity: 'OFFLINE' }));
    await billRepo.save(billRepo.create({ amountEtb: 1000, status: 'pending', billingPeriod: '2026-03' }));
    await paymentRepo.save(paymentRepo.create({ amount: 400, status: 'verified' }));
    await nrwRepo.save(
      nrwRepo.create({
        periodType: 'monthly',
        periodKey: '2026-03',
        operationalZone: null,
        nrwPercentage: 27.5,
        systemInputLiters: 100,
        billedAuthorizedLiters: 72.5,
        unbilledAuthorizedLiters: 0,
        apparentLossesLiters: 10,
        physicalLossesLiters: 17.5,
        nrwLiters: 27.5,
        calculatedAt: new Date(),
      }),
    );
    await alertRepo.save(alertRepo.create({ type: 'POSSIBLE_LEAK', meterId: 'M1', deviceId: 'd1', message: 'leak' }));
    await leakRepo.save(
      leakRepo.create({
        latitude: 9,
        longitude: 38,
        status: 'reported',
        severity: 'high',
        reportedAt: new Date(),
      }),
    );
    await ticketRepo.save(ticketRepo.create({ status: 'resolved', technicianId: 't1' }));
    await ticketRepo.save(ticketRepo.create({ status: 'open', technicianId: 't1' }));

    const denied = await invokeApp(app, '/api/admin/reports/executive-kpis', {
      method: 'GET',
      token: customerToken,
    });
    assert.equal(denied.status, 403);

    const kpis = await invokeApp(app, '/api/admin/reports/executive-kpis', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(kpis.status, 200);
    assert.equal(kpis.json.revenueBilledEtb, 1000);
    assert.equal(kpis.json.revenueCollectedEtb, 400);
    assert.equal(kpis.json.collectionRatePct, 40);
    assert.equal(kpis.json.activeNrwPercentage, 27.5);
    assert.equal(kpis.json.meterOnlinePct, 50);
    assert.ok(kpis.json.activeLeakAlerts >= 2);
  });

  it('exports financial CSV and PDF and rejects bad types', async () => {
    await billRepo.save(
      billRepo.create({
        billingPeriod: '2026-03',
        customerName: 'Abebe',
        usageLiters: 1200,
        amountEtb: 85,
        status: 'pending',
        isEstimated: false,
      }),
    );

    const bad = await invokeApp(app, '/api/admin/reports/unknown/export?format=csv', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(bad.status, 400);

    const csv = await invokeApp(app, '/api/admin/reports/financial/export?format=csv&periodKey=2026-03', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(csv.status, 200);
    assert.match(String(csv.headers['content-type'] || ''), /text\/csv/);
    assert.match(String(csv.text || ''), /Abebe/);

    const pdf = await invokeApp(app, '/api/admin/reports/financial/export?format=pdf&periodKey=2026-03', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(pdf.status, 200);
    assert.match(String(pdf.headers['content-type'] || ''), /pdf/);

    const xlsx = await invokeApp(app, '/api/admin/reports/nrw/export?format=xlsx', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(xlsx.status, 200);
    assert.match(String(xlsx.headers['content-type'] || ''), /spreadsheetml|octet-stream|xlsx/i);
  });
});
