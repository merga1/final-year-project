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
import { DevicesController } from '../src/devices/devices.controller';
import { DevicesService } from '../src/devices/devices.service';
import { DeviceKeyGuard } from '../src/devices/device-key.guard';
import { Device } from '../src/devices/device.entity';
import { ValveCommand } from '../src/devices/valve-command.entity';
import { DeviceCredential } from '../src/devices/device-credential.entity';
import { ReadingsService } from '../src/readings/readings.service';
import { AlertsService } from '../src/alerts/alerts.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { IotCredentialsAndValveLifecycle1710000003000 } from '../src/database/migrations/1710000003000-IotCredentialsAndValveLifecycle';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 3 Individual Device Auth & Async Valve Command Lifecycle', () => {
  let app: INestApplication;
  let jwtService: JwtService;

  const deviceRepo = new InMemoryRepository<Device>({
    defaults: {
      zone: 'Zone A',
      connectivity: 'ONLINE',
      valveState: 'OPEN',
      batteryPercent: 95,
      isSimulated: false,
    },
  });
  const commandRepo = new InMemoryRepository<ValveCommand>({
    defaults: {
      status: 'pending',
      executionTarget: 'HARDWARE',
      retryCount: 0,
      maxRetries: 3,
    },
  });
  const credentialRepo = new InMemoryRepository<DeviceCredential>({
    hiddenFields: ['secretHash'],
    defaults: { status: 'active', isSimulated: false },
  });

  const savedReadings: any[] = [];
  const emittedNotifications: any[] = [];

  const adminId = 'admin-uuid-1';
  const customerId = 'cust-uuid-1';
  const meterId = 'ESP32-HW-01';
  const simMeterId = 'ESP32-SIM-01';

  let adminToken: string;
  let customerToken: string;

  before(async () => {
    const stubCustomers = {
      findOne: async (id: string) => {
        if (id === adminId) {
          return { id: adminId, email: 'admin@test.local', name: 'Admin', role: 'admin', accountStatus: 'active', meterId: null };
        }
        if (id === customerId) {
          return { id: customerId, email: 'cust@test.local', name: 'Cust', role: 'customer', accountStatus: 'active', meterId };
        }
        return null;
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
      controllers: [DevicesController],
      providers: [
        DevicesService,
        DeviceKeyGuard,
        JwtStrategy,
        { provide: getRepositoryToken(Device), useValue: deviceRepo },
        { provide: getRepositoryToken(ValveCommand), useValue: commandRepo },
        { provide: getRepositoryToken(DeviceCredential), useValue: credentialRepo },
        {
          provide: ReadingsService,
          useValue: {
            create: async (r: any) => {
              const row = { id: `r-${savedReadings.length + 1}`, timestamp: new Date(), ...r };
              savedReadings.push(row);
              return row;
            },
          },
        },
        {
          provide: AlertsService,
          useValue: { createIfNotRecent: async () => null },
        },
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
        { provide: CustomersService, useValue: stubCustomers },
        { provide: TechniciansService, useValue: { findOne: async () => null } },
        { provide: AuthService, useValue: { isSessionActive: async () => true } },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    jwtService = moduleRef.get(JwtService);
    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local' });
    customerToken = jwtService.sign({
      sub: customerId,
      role: 'customer',
      email: 'cust@test.local',
      meterId,
    });
  });

  beforeEach(async () => {
    deviceRepo.clear();
    commandRepo.clear();
    credentialRepo.clear();
    savedReadings.length = 0;
    emittedNotifications.length = 0;

    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-hw-1',
        meterId,
        customerId,
        valveState: 'OPEN',
        connectivity: 'ONLINE',
        batteryPercent: 95,
        isSimulated: false,
      }),
    );
    await deviceRepo.save(
      deviceRepo.create({
        id: 'dev-sim-1',
        meterId: simMeterId,
        customerId: 'cust-sim-1',
        valveState: 'OPEN',
        connectivity: 'ONLINE',
        batteryPercent: 90,
        isSimulated: true,
      }),
    );
  });

  after(async () => {
    if (app) await app.close();
  });

  it('provisions per-device credentials, enforces them over global keys, rotates & revokes cleanly', async () => {
    const prevGlobalKey = process.env.DEVICE_API_KEY;
    process.env.DEVICE_API_KEY = 'legacy-shared-key';

    try {
      const rot1 = await invokeApp(app, `/api/admin/devices/${meterId}/credentials/rotate`, {
        method: 'POST',
        token: adminToken,
        body: { isSimulated: false },
      });
      assert.equal(rot1.status, 201);
      const key1 = rot1.json.apiKey;
      assert.ok(key1 && key1.startsWith('aqd_'));

      // Listing credentials never leaks secretHash
      const listRes = await invokeApp(app, `/api/admin/devices/${meterId}/credentials`, {
        token: adminToken,
      });
      assert.equal(listRes.status, 200);
      assert.equal('secretHash' in listRes.json[0], false);

      // Legacy global DEVICE_API_KEY must be rejected once per-device credential exists
      const legacyAttempt = await invokeApp(app, '/api/devices/reading', {
        method: 'POST',
        headers: { 'x-device-key': 'legacy-shared-key' },
        body: {
          meterId,
          flowRateLpm: 10,
          totalUsageLiters: 500,
          turbidityNtu: 1.2,
          valveState: 'OPEN',
          batteryPercent: 92,
        },
      });
      assert.equal(legacyAttempt.status, 401);

      // Valid individual device key succeeds
      const validReading = await invokeApp(app, '/api/devices/reading', {
        method: 'POST',
        headers: { 'x-device-key': key1 },
        body: {
          meterId,
          flowRateLpm: 10,
          totalUsageLiters: 500,
          turbidityNtu: 1.2,
          valveState: 'OPEN',
          batteryPercent: 92,
          sequenceNumber: 1,
          deviceTimestamp: new Date().toISOString(),
        },
      });
      assert.equal(validReading.status, 201);
      assert.equal(savedReadings[0].isSimulated, false);
      assert.equal(savedReadings[0].sequenceNumber, 1);

      // Rotate key -> old key1 immediately fails, new key2 works
      const rot2 = await invokeApp(app, `/api/admin/devices/${meterId}/credentials/rotate`, {
        method: 'POST',
        token: adminToken,
        body: { isSimulated: false },
      });
      const key2 = rot2.json.apiKey;
      assert.notEqual(key2, key1);

      const oldKeyTry = await invokeApp(app, `/api/devices/${meterId}/commands/pending`, {
        headers: { 'x-device-key': key1 },
      });
      assert.equal(oldKeyTry.status, 401);

      const newKeyTry = await invokeApp(app, `/api/devices/${meterId}/commands/pending`, {
        headers: { 'x-device-key': key2 },
      });
      assert.equal(newKeyTry.status, 200);

      // Revoke all credentials -> key2 fails
      await invokeApp(app, `/api/admin/devices/${meterId}/credentials/revoke`, {
        method: 'POST',
        token: adminToken,
      });
      const revokedTry = await invokeApp(app, `/api/devices/${meterId}/commands/pending`, {
        headers: { 'x-device-key': key2 },
      });
      assert.equal(revokedTry.status, 401);
    } finally {
      if (prevGlobalKey === undefined) delete process.env.DEVICE_API_KEY;
      else process.env.DEVICE_API_KEY = prevGlobalKey;
    }
  });

  it('executes async valve command lifecycle: pending -> dispatched -> acknowledged without premature state mutation', async () => {
    const rot = await invokeApp(app, `/api/admin/devices/${meterId}/credentials/rotate`, {
      method: 'POST',
      token: adminToken,
      body: { isSimulated: false },
    });
    const hwKey = rot.json.apiKey;

    // 1. Customer queues CLOSED command -> pending: true, device stays OPEN until ack!
    const reqCmd = await invokeApp(app, '/api/mobile/valve', {
      method: 'POST',
      token: customerToken,
      body: { valveState: 'CLOSED' },
    });
    assert.equal(reqCmd.status, 201);
    assert.equal(reqCmd.json.pending, true);
    assert.equal(reqCmd.json.status, 'pending');
    assert.equal(reqCmd.json.requestedState, 'CLOSED');
    assert.equal(reqCmd.json.valveState, 'OPEN');
    assert.equal(reqCmd.json.executionTarget, 'HARDWARE');

    const deviceBeforeAck = await deviceRepo.findOneBy({ meterId });
    assert.equal(deviceBeforeAck?.valveState, 'OPEN');

    // Stale telemetry arriving before ack must NOT overwrite valveState while command is active
    await invokeApp(app, '/api/devices/reading', {
      method: 'POST',
      headers: { 'x-device-key': hwKey },
      body: {
        meterId,
        flowRateLpm: 5,
        totalUsageLiters: 510,
        turbidityNtu: 1.0,
        valveState: 'OPEN',
        batteryPercent: 95,
      },
    });
    assert.equal((await deviceRepo.findOneBy({ meterId }))?.valveState, 'OPEN');

    // 2. Hardware polls pending commands -> status becomes dispatched
    const pollRes = await invokeApp(app, `/api/devices/${meterId}/commands/pending`, {
      headers: { 'x-device-key': hwKey },
    });
    assert.equal(pollRes.status, 200);
    assert.equal(pollRes.json.commands.length, 1);
    assert.equal(pollRes.json.commands[0].id, reqCmd.json.commandId);
    assert.equal(pollRes.json.commands[0].status, 'dispatched');

    // 3. Hardware acknowledges command -> status acknowledged, device valveState becomes CLOSED!
    const ackRes = await invokeApp(
      app,
      `/api/devices/${meterId}/commands/${reqCmd.json.commandId}/ack`,
      {
        method: 'POST',
        headers: { 'x-device-key': hwKey },
        body: { status: 'acknowledged', actualValveState: 'CLOSED', executionMode: 'HARDWARE' },
      },
    );
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.json.valveState, 'CLOSED');
    assert.equal(ackRes.json.command.status, 'acknowledged');

    const deviceAfterAck = await deviceRepo.findOneBy({ meterId });
    assert.equal(deviceAfterAck?.valveState, 'CLOSED');

    // Customer polling command status sees acknowledged
    const statusRes = await invokeApp(
      app,
      `/api/mobile/valve/commands/${reqCmd.json.commandId}`,
      { token: customerToken },
    );
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.json.status, 'acknowledged');
  });

  it('handles failure, retry limits, command timeout, and simulated vs hardware separation', async () => {
    const simRot = await invokeApp(app, `/api/admin/devices/${simMeterId}/credentials/rotate`, {
      method: 'POST',
      token: adminToken,
      body: { isSimulated: true },
    });
    const simKey = simRot.json.apiKey;

    // Simulated meter reading & command keep SIMULATOR tags separate from HARDWARE
    const simReading = await invokeApp(app, '/api/devices/reading', {
      method: 'POST',
      headers: { 'x-device-key': simKey },
      body: {
        meterId: simMeterId,
        flowRateLpm: 12,
        totalUsageLiters: 900,
        turbidityNtu: 1.5,
        valveState: 'OPEN',
        batteryPercent: 89,
      },
    });
    assert.equal(simReading.status, 201);
    assert.equal(savedReadings[0].isSimulated, true);

    const adminCmd = await invokeApp(app, `/api/admin/devices/${simMeterId}/valve`, {
      method: 'POST',
      token: adminToken,
      body: { valveState: 'CLOSED' },
    });
    assert.equal(adminCmd.json.executionTarget, 'SIMULATOR');
    const cmdId = adminCmd.json.commandId;

    // Simulator reports failure -> device stays OPEN, notifications sent
    const failAck = await invokeApp(app, `/api/devices/${simMeterId}/commands/${cmdId}/ack`, {
      method: 'POST',
      headers: { 'x-device-key': simKey },
      body: {
        status: 'failed',
        executionMode: 'SIMULATOR',
        failureReason: 'Simulated solenoid jam',
      },
    });
    assert.equal(failAck.status, 200);
    assert.equal(failAck.json.command.status, 'failed');
    assert.equal((await deviceRepo.findOneBy({ meterId: simMeterId }))?.valveState, 'OPEN');
    assert.ok(emittedNotifications.some((n) => n.type === 'valve_failed'));

    // Admin retries command (retryCount: 1) -> status returns to pending
    const retryRes = await invokeApp(app, `/api/admin/devices/commands/${cmdId}/retry`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(retryRes.status, 201);
    assert.equal(retryRes.json.status, 'pending');
    assert.equal(retryRes.json.retryCount, 1);

    // Simulate expired command -> sweep marks timed_out and rejects late ack with 409
    await commandRepo.update(cmdId, { expiresAt: new Date(Date.now() - 5000) });
    const listAfterExpiry = await invokeApp(app, `/api/admin/devices/${simMeterId}/commands`, {
      token: adminToken,
    });
    assert.equal(listAfterExpiry.json[0].status, 'timed_out');

    const lateAck = await invokeApp(app, `/api/devices/${simMeterId}/commands/${cmdId}/ack`, {
      method: 'POST',
      headers: { 'x-device-key': simKey },
      body: { status: 'acknowledged', actualValveState: 'CLOSED', executionMode: 'SIMULATOR' },
    });
    assert.equal(lateAck.status, 409);

    // Verify migration 003 safely supports Postgres & SQLite query runners
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const m3 = new IotCredentialsAndValveLifecycle1710000003000();
      const createdTables: string[] = [];
      const mockQr: any = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => name !== 'device_credentials',
        hasColumn: async () => false,
        createTable: async (t: any) => createdTables.push(t.name),
        dropTable: async () => undefined,
        addColumn: async () => undefined,
        getTable: async () => ({ name: 'device_credentials', indices: [] }),
        createIndex: async () => undefined,
      };
      await m3.up(mockQr);
      assert.deepEqual(createdTables, ['device_credentials']);
    }
  });
});
