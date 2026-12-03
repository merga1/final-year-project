process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';
process.env.AUTH_RATE_LIMIT_MAX = '100';

import 'reflect-metadata';
import { describe, it, before, after, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';

import { configureApp } from '../src/app.config';
import { AppController } from '../src/app.controller';
import { AppService } from '../src/app.service';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { AuthRateLimitGuard } from '../src/auth/guards/rate-limit.guard';
import { RefreshSession } from '../src/auth/refresh-session.entity';
import { PasswordResetToken } from '../src/auth/password-reset-token.entity';
import { Customer } from '../src/customers/customer.entity';
import { CustomersController } from '../src/customers/customers.controller';
import { CustomersService } from '../src/customers/customers.service';
import { Technician } from '../src/technicians/technician.entity';
import { TechniciansController } from '../src/technicians/technicians.controller';
import { TechniciansService } from '../src/technicians/technicians.service';
import { DevicesController } from '../src/devices/devices.controller';
import { DevicesService } from '../src/devices/devices.service';
import { ReadingsController } from '../src/readings/readings.controller';
import { ReadingsService } from '../src/readings/readings.service';
import { BillingController } from '../src/billing/billing.controller';
import { BillingService } from '../src/billing/billing.service';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { SupportTicketsController } from '../src/support-tickets/support-tickets.controller';
import { SupportTicketsService } from '../src/support-tickets/support-tickets.service';
import { AlertsService } from '../src/alerts/alerts.service';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { getDatabaseUrl, getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 1 Security, RBAC, Sessions & Secrets Integration Suite', () => {
  let app: INestApplication;
  let rateGuard: AuthRateLimitGuard;

  const customerRepo = new InMemoryRepository<Customer>({
    hiddenFields: ['passwordHash'],
    defaults: {
      role: 'customer',
      accountStatus: 'active',
      zone: 'Zone A',
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });
  const techRepo = new InMemoryRepository<Technician>({
    hiddenFields: ['passwordHash'],
    defaults: {
      accountStatus: 'active',
      status: 'on_duty',
      mustChangePassword: false,
      zone: 'Zone A',
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });
  const refreshRepo = new InMemoryRepository<RefreshSession>();
  const resetRepo = new InMemoryRepository<PasswordResetToken>();
  const ticketRepo = new InMemoryRepository<SupportTicket>();

  let customerId: string;
  let technicianId: string;

  before(async () => {
    const admin = await customerRepo.save(
      customerRepo.create({
        name: 'Test Admin',
        firstName: 'Test',
        lastName: 'Admin',
        email: 'admin@test.local',
        passwordHash: await bcrypt.hash('adminPass123', 10),
        role: 'admin',
        accountStatus: 'active',
        zone: 'HQ',
      }),
    );
    assert.ok(admin.id);

    const customer = await customerRepo.save(
      customerRepo.create({
        name: 'Test Customer',
        firstName: 'Test',
        lastName: 'Customer',
        email: 'customer@test.local',
        passwordHash: await bcrypt.hash('custPass123', 10),
        role: 'customer',
        accountStatus: 'active',
        meterId: null as any,
        zone: 'Zone A',
      }),
    );
    customerId = customer.id;

    const tech = await techRepo.save(
      techRepo.create({
        name: 'Test Technician',
        firstName: 'Test',
        lastName: 'Technician',
        email: 'tech@test.local',
        passwordHash: await bcrypt.hash('techPass123', 10),
        accountStatus: 'active',
        status: 'on_duty',
        mustChangePassword: false,
        zone: 'Zone A',
      }),
    );
    technicianId = tech.id;

    const noopDevices = {
      findByMeterId: async () => null,
      findByCustomerId: async () => null,
      updateByMeterId: async () => undefined,
      unassignCustomer: async () => undefined,
      setValve: async () => ({
        command: { id: 'cmd-1', status: 'pending', executionTarget: 'HARDWARE', expiresAt: new Date() },
        valveState: 'OPEN',
        requestedState: 'CLOSED',
        pending: true,
      }),
      authenticateDeviceRequest: async () => ({ mode: 'dev_open', meterId: 'test', isSimulated: false }),
      findAll: async () => [],
      create: async () => ({}),
      resolve: async () => ({}),
      ingestReading: async () => ({}),
      count: async () => 0,
      countByConnectivity: async () => 0,
      findRecent: async () => [],
    };
    const noopReadings = {
      findByMeterId: async () => [],
      getDailyUsage: async () => [],
      getZoneUsage: async () => [],
      getQualityTrend: async () => [],
      findLatestByMeterId: async () => null,
      usageSince: async () => 0,
    };
    const noopBilling = {
      findAll: async () => [],
      findByCustomer: async () => [],
      update: async () => ({}),
      countByStatus: async () => 0,
      totalCollected: async () => 0,
      totalPending: async () => 0,
    };
    const noopPayments = {
      findAll: async () => [],
      findByCustomer: async () => [],
      createForCustomer: async () => ({}),
      createChapaPayment: async () => ({}),
      countByStatus: async () => 0,
    };
    const noopAlerts = {
      findAll: async () => [],
      findByMeterId: async () => [],
      countOpenCritical: async () => 0,
      acknowledge: async () => ({}),
    };
    const noopTickets = {
      findAll: async () => [],
      findByCustomer: async () => [],
      findByTechnician: async () => [],
      closeLegacyRegistrationTickets: async () => undefined,
      count: async () => 0,
      countOpen: async () => 0,
      findRecent: async () => [],
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [
        AppController,
        AuthController,
        CustomersController,
        TechniciansController,
        DevicesController,
        ReadingsController,
        BillingController,
        PaymentsController,
        SupportTicketsController,
      ],
      providers: [
        AppService,
        AuthService,
        JwtStrategy,
        AuthRateLimitGuard,
        CustomersService,
        TechniciansService,
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Technician), useValue: techRepo },
        { provide: getRepositoryToken(RefreshSession), useValue: refreshRepo },
        { provide: getRepositoryToken(PasswordResetToken), useValue: resetRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: DevicesService, useValue: noopDevices },
        { provide: ReadingsService, useValue: noopReadings },
        { provide: BillingService, useValue: noopBilling },
        { provide: PaymentsService, useValue: noopPayments },
        { provide: AlertsService, useValue: noopAlerts },
        { provide: SupportTicketsService, useValue: noopTickets },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    rateGuard = moduleRef.get(AuthRateLimitGuard);
  });

  beforeEach(async () => {
    rateGuard.resetForTests();
    await customerRepo.update(customerId, {
      accountStatus: 'active',
      failedLoginAttempts: 0,
      lockedUntil: null,
    });
    await techRepo.update(technicianId, {
      accountStatus: 'active',
      failedLoginAttempts: 0,
      lockedUntil: null,
    });
  });

  after(async () => {
    if (app) await app.close();
  });

  const req = (
    path: string,
    options: { method?: string; token?: string; body?: unknown; ip?: string } = {},
  ) => invokeApp(app, path, options);

  it('rejects missing or insecure secrets in production/serverless env config', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSecret = process.env.JWT_SECRET;
    const prevVercel = process.env.VERCEL;
    const prevDb = process.env.DATABASE_URL;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.JWT_SECRET;
      assert.throws(() => getJwtSecret(), /JWT_SECRET/);

      process.env.JWT_SECRET = 'change-me-in-production';
      assert.throws(() => getJwtSecret(), /JWT_SECRET/);

      process.env.VERCEL = '1';
      delete process.env.DATABASE_URL;
      assert.throws(() => getDatabaseUrl(), /DATABASE_URL/);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.JWT_SECRET = prevSecret;
      if (prevVercel === undefined) delete process.env.VERCEL;
      else process.env.VERCEL = prevVercel;
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
    }
  });

  it('strips passwordHash from all customer and technician admin APIs', async () => {
    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'admin@test.local', password: 'adminPass123' },
    });
    assert.equal(adminLogin.status, 200);
    const adminToken = adminLogin.json.accessToken;

    const customersRes = await req('/api/admin/customers', { token: adminToken });
    assert.equal(customersRes.status, 200);
    assert.ok(Array.isArray(customersRes.json) && customersRes.json.length > 0);
    for (const c of customersRes.json) {
      assert.equal('passwordHash' in c, false, 'customer list leaked passwordHash');
      assert.equal('failedLoginAttempts' in c, false);
    }

    const oneCustomer = await req(`/api/admin/customers/${customerId}`, { token: adminToken });
    assert.equal(oneCustomer.status, 200);
    assert.equal('passwordHash' in oneCustomer.json, false, 'customer detail leaked passwordHash');

    const techsRes = await req('/api/admin/technicians', { token: adminToken });
    assert.equal(techsRes.status, 200);
    assert.ok(Array.isArray(techsRes.json) && techsRes.json.length > 0);
    for (const t of techsRes.json) {
      assert.equal('passwordHash' in t, false, 'technician list leaked passwordHash');
    }

    const oneTech = await req(`/api/admin/technicians/${technicianId}`, { token: adminToken });
    assert.equal(oneTech.status, 200);
    assert.equal('passwordHash' in oneTech.json, false, 'technician detail leaked passwordHash');
  });

  it('enforces @Roles strictly across /api/mobile/*, /api/technician/*, and /api/admin/*', async () => {
    const adminLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'admin@test.local', password: 'adminPass123' },
    });
    const custLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    const techLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'tech@test.local', password: 'techPass123', role: 'technician' },
    });

    const adminToken = adminLogin.json.accessToken;
    const custToken = custLogin.json.accessToken;
    const techToken = techLogin.json.accessToken;

    for (const path of [
      '/api/mobile/home',
      '/api/mobile/bills',
      '/api/mobile/readings',
      '/api/mobile/readings/daily',
      '/api/mobile/payments',
      '/api/mobile/support-tickets',
    ]) {
      const r = await req(path, { token: techToken });
      assert.equal(r.status, 403, `Expected 403 for technician on ${path}`);
    }
    const techValve = await req('/api/mobile/valve', {
      method: 'POST',
      token: techToken,
      body: { valveState: 'CLOSED' },
    });
    assert.equal(techValve.status, 403);

    assert.equal((await req('/api/mobile/home', { token: adminToken })).status, 403);
    assert.equal((await req('/api/technician/home', { token: adminToken })).status, 403);
    assert.equal((await req('/api/admin/customers', { token: custToken })).status, 403);
    assert.equal((await req('/api/technician/home', { token: custToken })).status, 403);

    assert.equal((await req('/api/mobile/home', { token: custToken })).status, 200);
    assert.equal((await req('/api/technician/home', { token: techToken })).status, 200);
  });

  it('immediately rejects suspended technicians and suspended customers via JwtStrategy', async () => {
    const custLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    const techLogin = await req('/auth/login', {
      method: 'POST',
      body: { email: 'tech@test.local', password: 'techPass123', role: 'technician' },
    });

    assert.equal((await req('/api/mobile/home', { token: custLogin.json.accessToken })).status, 200);
    assert.equal((await req('/api/technician/home', { token: techLogin.json.accessToken })).status, 200);

    await customerRepo.update(customerId, { accountStatus: 'suspended' });
    await techRepo.update(technicianId, { accountStatus: 'suspended' });

    assert.equal((await req('/api/mobile/home', { token: custLogin.json.accessToken })).status, 401);
    assert.equal((await req('/api/technician/home', { token: techLogin.json.accessToken })).status, 401);
  });

  it('supports refresh token rotation, reuse revocation detection, and logout revocation', async () => {
    const login = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    assert.equal(login.status, 200);
    const { accessToken: token1, refreshToken: refresh1 } = login.json;
    assert.ok(token1 && refresh1);

    const refreshed = await req('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refresh1 },
    });
    assert.equal(refreshed.status, 200);
    const { accessToken: token2, refreshToken: refresh2 } = refreshed.json;
    assert.notEqual(refresh2, refresh1);

    assert.equal((await req('/api/mobile/home', { token: token2 })).status, 200);

    const reuseAttempt = await req('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refresh1 },
    });
    assert.equal(reuseAttempt.status, 401);

    assert.equal(
      (await req('/auth/refresh', { method: 'POST', body: { refreshToken: refresh2 } })).status,
      401,
    );
    assert.equal((await req('/api/mobile/home', { token: token2 })).status, 401);

    const login2 = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    const out = await req('/auth/logout', {
      method: 'POST',
      token: login2.json.accessToken,
      body: { refreshToken: login2.json.refreshToken },
    });
    assert.equal(out.status, 200);
    assert.equal((await req('/api/mobile/home', { token: login2.json.accessToken })).status, 401);
  });

  it('locks accounts after 5 failed password attempts, resets passwords safely, and enforces rate limits', async () => {
    for (let i = 0; i < 5; i++) {
      const bad = await req('/auth/login', {
        method: 'POST',
        body: { email: 'customer@test.local', password: 'wrong-password' },
      });
      assert.equal(bad.status, 401);
    }

    const locked = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    assert.equal(locked.status, 429);

    await customerRepo.update(customerId, { failedLoginAttempts: 0, lockedUntil: null });

    const forgotUnknown = await req('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'nobody@test.local' },
    });
    const forgotKnown = await req('/auth/forgot-password', {
      method: 'POST',
      body: { email: 'customer@test.local' },
    });
    assert.equal(forgotUnknown.status, 200);
    assert.equal(forgotKnown.status, 200);
    assert.deepEqual(forgotUnknown.json, forgotKnown.json);

    const sessionBeforeReset = await req('/auth/login', {
      method: 'POST',
      body: { email: 'customer@test.local', password: 'custPass123' },
    });
    assert.equal(sessionBeforeReset.status, 200);

    const rawReset = 'known-test-reset-token-hex';
    await resetRepo.save(
      resetRepo.create({
        userId: customerId,
        role: 'customer',
        tokenHash: crypto.createHash('sha256').update(rawReset).digest('hex'),
        expiresAt: new Date(Date.now() + 10 * 60_000),
        usedAt: null,
      }),
    );

    const resetRes = await req('/auth/reset-password', {
      method: 'POST',
      body: { token: rawReset, newPassword: 'newCustPass456' },
    });
    assert.equal(resetRes.status, 200);

    assert.equal(
      (await req('/api/mobile/home', { token: sessionBeforeReset.json.accessToken })).status,
      401,
    );

    const resetReuse = await req('/auth/reset-password', {
      method: 'POST',
      body: { token: rawReset, newPassword: 'anotherPass789' },
    });
    assert.equal(resetReuse.status, 400);

    assert.equal(
      (await req('/auth/login', {
        method: 'POST',
        body: { email: 'customer@test.local', password: 'newCustPass456' },
      })).status,
      200,
    );

    // Rate limiter test: exceed AUTH_RATE_LIMIT_MAX (100) from one IP on /auth/forgot-password
    rateGuard.resetForTests();
    let throttled = false;
    for (let i = 0; i < 105; i++) {
      const r = await req('/auth/forgot-password', {
        method: 'POST',
        ip: '10.20.30.40',
        body: { email: 'rate@test.local' },
      });
      if (r.status === 429) {
        throttled = true;
        break;
      }
    }
    assert.equal(throttled, true, 'Expected AuthRateLimitGuard to return HTTP 429');
  });
});
