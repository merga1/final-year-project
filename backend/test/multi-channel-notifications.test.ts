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
import { NotificationsController } from '../src/notifications/notifications.controller';
import { NotificationsService } from '../src/notifications/notifications.service';
import { NotificationDispatcherService, isWithinQuietHours } from '../src/notifications/notification-dispatcher.service';
import { Notification } from '../src/notifications/notification.entity';
import { NotificationPreference } from '../src/notifications/notification-preference.entity';
import { NotificationDelivery } from '../src/notifications/notification-delivery.entity';
import { Customer } from '../src/customers/customer.entity';
import { Technician } from '../src/technicians/technician.entity';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { MultiChannelNotifications1710000010000 } from '../src/database/migrations/1710000010000-MultiChannelNotifications';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Phase 2 Task 2.5 Multi-Channel Notifications & Preferences Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let notificationsService: NotificationsService;
  let dispatcher: NotificationDispatcherService;

  const notifRepo = new InMemoryRepository<Notification>({ defaults: { read: false, audience: 'customer' } });
  const prefRepo = new InMemoryRepository<NotificationPreference>({
    defaults: { inAppEnabled: true, pushEnabled: true, smsEnabled: false, emailEnabled: false },
  });
  const deliveryRepo = new InMemoryRepository<NotificationDelivery>({ defaults: { attempts: 0, status: 'pending' } });
  const customerRepo = new InMemoryRepository<Customer>({
    defaults: { role: 'customer', accountStatus: 'active', category: 'residential' },
    hiddenFields: ['passwordHash'],
  });
  const techRepo = new InMemoryRepository<Technician>({
    defaults: { accountStatus: 'active', status: 'on_duty' },
    hiddenFields: ['passwordHash'],
  });

  const adminId = 'admin-notif';
  const custId = 'cust-notif-1';
  let adminToken: string;
  let custToken: string;

  before(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [NotificationsController],
      providers: [
        NotificationsService,
        NotificationDispatcherService,
        JwtStrategy,
        { provide: getRepositoryToken(Notification), useValue: notifRepo },
        { provide: getRepositoryToken(NotificationPreference), useValue: prefRepo },
        { provide: getRepositoryToken(NotificationDelivery), useValue: deliveryRepo },
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Technician), useValue: techRepo },
        {
          provide: CustomersService,
          useValue: {
            findOne: async (id: string) =>
              id === adminId
                ? { id: adminId, name: 'Admin N', email: 'admin@test.local', role: 'admin', accountStatus: 'active' }
                : customerRepo.findOneBy({ id }),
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
    notificationsService = moduleRef.get(NotificationsService);
    dispatcher = moduleRef.get(NotificationDispatcherService);

    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local' });
    custToken = jwtService.sign({ sub: custId, role: 'customer', email: 'betty@test.local' });
  });

  after(async () => {
    await app.close();
  });

  beforeEach(async () => {
    notifRepo.clear();
    prefRepo.clear();
    deliveryRepo.clear();
    customerRepo.clear();
    techRepo.clear();
    dispatcher.setTransport(null);

    await customerRepo.save(
      customerRepo.create({
        id: custId,
        name: 'Betty M',
        email: 'betty@test.local',
        phone: '+251911778899',
      }),
    );
  });

  it('manages notification preferences, push token registration, and quiet hours validation', async () => {
    const defRes = await invokeApp(app, '/api/notifications/preferences', {
      method: 'GET',
      token: custToken,
    });
    assert.equal(defRes.status, 200);
    assert.equal(defRes.json.inAppEnabled, true);
    assert.equal(defRes.json.smsEnabled, false);

    const badQuiet = await invokeApp(app, '/api/notifications/preferences', {
      method: 'PATCH',
      token: custToken,
      body: { quietHoursStart: '25:99' },
    });
    assert.equal(badQuiet.status, 400);

    const patchRes = await invokeApp(app, '/api/notifications/preferences', {
      method: 'PATCH',
      token: custToken,
      body: {
        smsEnabled: true,
        emailEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '06:00',
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.smsEnabled, true);
    assert.equal(patchRes.json.emailEnabled, true);

    const tokenRes = await invokeApp(app, '/api/notifications/push-token', {
      method: 'POST',
      token: custToken,
      body: { devicePushToken: 'fcm_token_device_123' },
    });
    assert.equal(tokenRes.status, 201);
    assert.equal(tokenRes.json.devicePushToken, 'fcm_token_device_123');

    assert.equal(isWithinQuietHours('22:00', '06:00', new Date('2026-10-10T23:30:00Z')), true);
    assert.equal(isWithinQuietHours('22:00', '06:00', new Date('2026-10-10T10:00:00Z')), false);
  });

  it('dispatches push/SMS/email, enforces quiet hours vs urgent bypass, and retries failed deliveries', async () => {
    await notificationsService.updatePreferences(custId, 'customer', {
      inAppEnabled: true,
      pushEnabled: true,
      smsEnabled: true,
      emailEnabled: true,
      devicePushToken: 'fcm_abc_1',
      quietHoursStart: '22:00',
      quietHoursEnd: '06:00',
    });

    const dispatched: Array<{ channel: string; recipient: string }> = [];
    let failSmsOnce = true;

    dispatcher.setTransport(async (payload) => {
      dispatched.push({ channel: payload.channel, recipient: payload.recipient });
      if (payload.channel === 'sms' && failSmsOnce) {
        failSmsOnce = false;
        return { ok: false, error: 'SMS gateway timeout' };
      }
      return { ok: true, providerRef: `ref_${payload.channel}_ok` };
    });

    // Daytime billing reminder -> dispatches all 3 external channels + in_app; SMS fails once
    await notificationsService.create(
      {
        userId: custId,
        audience: 'customer',
        type: 'bill_generated',
        title: 'Monthly Water Bill',
        message: 'ETB 240 due soon',
      },
      { dispatchNow: new Date('2026-10-10T14:00:00Z') },
    );

    const deliveriesRes = await invokeApp(app, '/api/admin/notifications/deliveries', {
      method: 'GET',
      token: adminToken,
    });
    assert.equal(deliveriesRes.status, 200);
    assert.equal(deliveriesRes.json.length, 4);
    const failedSms = deliveriesRes.json.find((d: any) => d.channel === 'sms' && d.status === 'failed');
    assert.ok(failedSms);
    assert.equal(failedSms.recipient, '+251911778899');

    // Retry failed SMS delivery as admin
    const retryRes = await invokeApp(app, `/api/admin/notifications/deliveries/${failedSms.id}/retry`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(retryRes.status, 201);
    assert.equal(retryRes.json.status, 'sent');
    assert.equal(retryRes.json.attempts, 2);

    // Non-urgent reminder at 23:15 UTC -> skipped due to quiet hours
    dispatched.length = 0;
    await notificationsService.create(
      {
        userId: custId,
        audience: 'customer',
        type: 'bill_generated',
        title: 'Nightly reminder',
        message: 'Non-urgent',
      },
      { dispatchNow: new Date('2026-10-10T23:15:00Z') },
    );
    assert.equal(dispatched.length, 0);

    // Urgent possible leak / turbidity alert at 23:15 UTC -> bypasses quiet hours!
    await notificationsService.create(
      {
        userId: custId,
        audience: 'customer',
        type: 'high_flow',
        title: 'Possible Leak Detected',
        message: 'Continuous night flow detected',
      },
      { dispatchNow: new Date('2026-10-10T23:15:00Z') },
    );
    assert.equal(dispatched.length, 3);

    // Migration 010 check on Postgres & SQLite
    const mig = new MultiChannelNotifications1710000010000();
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const created: string[] = [];
      await mig.up({
        connection: { options: { type: dbType } },
        hasTable: async () => false,
        getTable: async () => ({ indices: [] }),
        createTable: async (tbl: any) => {
          created.push(tbl.name);
        },
        createIndex: async () => undefined,
      } as any);
      assert.deepEqual(created, ['notification_preferences', 'notification_deliveries']);
    }
  });
});
