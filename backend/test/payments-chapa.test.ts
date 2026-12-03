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
import * as crypto from 'crypto';

import { configureApp } from '../src/app.config';
import { PaymentsController } from '../src/payments/payments.controller';
import { PaymentsService } from '../src/payments/payments.service';
import { ChapaGatewayService } from '../src/payments/chapa-gateway.service';
import { Payment } from '../src/payments/payment.entity';
import { PaymentWebhookEvent } from '../src/payments/payment-webhook-event.entity';
import { BillingService } from '../src/billing/billing.service';
import { CustomersService } from '../src/customers/customers.service';
import { TechniciansService } from '../src/technicians/technicians.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { PaymentsVerificationAndWebhooks1710000005000 } from '../src/database/migrations/1710000005000-PaymentsVerificationAndWebhooks';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

describe('Task 5 Chapa Payments Lifecycle, Webhooks & Reconciliation Suite', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let paymentsService: PaymentsService;

  const paymentRepo = new InMemoryRepository<Payment>({
    defaults: { currency: 'ETB', method: 'chapa', status: 'pending' },
  });
  const webhookRepo = new InMemoryRepository<PaymentWebhookEvent>();

  const webhookSecret = 'chapa-webhook-hmac-test-secret';
  const adminId = 'admin-uuid-1';
  const cust1Id = 'cust-pay-1';
  const cust2Id = 'cust-pay-2';

  let billsMap = new Map<string, any>();
  let emittedNotifications: any[] = [];
  let gatewayVerifyBehavior: (txRef: string) => Promise<any>;
  let gatewayInitBehavior: (params: any) => Promise<any>;

  let adminToken: string;
  let cust1Token: string;
  let cust2Token: string;

  before(async () => {
    process.env.CHAPA_WEBHOOK_SECRET = webhookSecret;

    const gatewayMock: Partial<ChapaGatewayService> = {
      isConfigured: () => true,
      getWebhookSecret: () => webhookSecret,
      verifyWebhookSignature(rawBody, payload, headers) {
        return new ChapaGatewayService().verifyWebhookSignature(rawBody, payload, headers);
      },
      initializeTransaction: async (params) => gatewayInitBehavior(params),
      verifyTransaction: async (txRef) => gatewayVerifyBehavior(txRef),
    };

    const billingStub = {
      findOne: async (id: string) => {
        const b = billsMap.get(id);
        if (!b) throw new Error('Bill not found');
        return { ...b };
      },
      update: async (id: string, data: any) => {
        const b = billsMap.get(id);
        if (b) billsMap.set(id, { ...b, ...data });
        return billsMap.get(id);
      },
    };

    const customersStub = {
      findOne: async (id: string) => {
        if (id === adminId) {
          return { id: adminId, name: 'Admin', email: 'admin@test.local', role: 'admin', accountStatus: 'active' };
        }
        if (id === cust1Id) {
          return { id: cust1Id, name: 'Alice Pay', firstName: 'Alice', lastName: 'Pay', email: 'alice@test.local', role: 'customer', accountStatus: 'active' };
        }
        if (id === cust2Id) {
          return { id: cust2Id, name: 'Bob Other', firstName: 'Bob', lastName: 'Other', email: 'bob@test.local', role: 'customer', accountStatus: 'active' };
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
      controllers: [PaymentsController],
      providers: [
        PaymentsService,
        JwtStrategy,
        { provide: getRepositoryToken(Payment), useValue: paymentRepo },
        { provide: getRepositoryToken(PaymentWebhookEvent), useValue: webhookRepo },
        { provide: ChapaGatewayService, useValue: gatewayMock },
        { provide: BillingService, useValue: billingStub },
        { provide: CustomersService, useValue: customersStub },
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
    paymentsService = moduleRef.get(PaymentsService);

    adminToken = jwtService.sign({ sub: adminId, role: 'admin', email: 'admin@test.local' });
    cust1Token = jwtService.sign({ sub: cust1Id, role: 'customer', email: 'alice@test.local' });
    cust2Token = jwtService.sign({ sub: cust2Id, role: 'customer', email: 'bob@test.local' });
  });

  beforeEach(() => {
    paymentRepo.clear();
    webhookRepo.clear();
    emittedNotifications = [];
    billsMap = new Map([
      [
        'bill-1',
        {
          id: 'bill-1',
          customerId: cust1Id,
          customerName: 'Alice Pay',
          amountEtb: 420,
          status: 'pending',
          dueDate: '2099-01-01',
          graceUntil: '2099-01-06',
        },
      ],
    ]);
    gatewayInitBehavior = async (params) => ({
      configured: true,
      checkoutUrl: `https://checkout.chapa.co/pay/${params.txRef}`,
      gatewayStatus: 'processing',
    });
    gatewayVerifyBehavior = async (txRef) => ({
      verified: true,
      status: 'success',
      txRef,
      amount: 420,
      currency: 'ETB',
      gatewayRef: `CH-GW-${txRef}`,
    });
  });

  after(async () => {
    if (app) await app.close();
  });

  it('enforces bill ownership, server-side amounts, and idempotent Chapa checkout initialization', async () => {
    // Another customer cannot initiate payment for Alice's bill
    const crossCustomer = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust2Token,
      body: { billId: 'bill-1' },
    });
    assert.equal(crossCustomer.status, 403);

    // Client tries passing tampered lower amount (10 ETB) for 420 ETB bill -> server enforces 420 ETB
    const init1 = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1', amount: 10, idempotencyKey: 'idem-bill-1-try-1' },
    });
    assert.equal(init1.status, 201);
    assert.equal(init1.json.payment.status, 'processing');
    assert.equal(init1.json.payment.amount, 420);
    assert.equal(init1.json.payment.expectedAmountEtb, 420);
    assert.ok(init1.json.checkoutUrl.includes(init1.json.payment.txRef));

    // Retrying with same idempotencyKey returns existing transaction without duplicate
    const init2 = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1', idempotencyKey: 'idem-bill-1-try-1' },
    });
    assert.equal(init2.json.payment.id, init1.json.payment.id);
    assert.equal(init2.json.idempotent, true);
    assert.equal(await paymentRepo.count(), 1);
  });

  it('rejects unsigned/forged webhooks, verifies amounts server-side, and settles bills idempotently', async () => {
    const initRes = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1' },
    });
    const payment = initRes.json.payment;
    const txRef = payment.txRef;

    const webhookPayload = {
      event: 'charge.success',
      tx_ref: txRef,
      reference: 'CH-GW-9988',
      status: 'success',
      amount: 420,
      currency: 'ETB',
    };

    // 1. Forged webhook signature -> 401 and bill remains pending!
    const badSig = await invokeApp(app, '/api/payments/chapa/webhook', {
      method: 'POST',
      headers: { 'chapa-signature': 'deadbeef0000' },
      body: webhookPayload,
    });
    assert.equal(badSig.status, 401);
    assert.equal(billsMap.get('bill-1')?.status, 'pending');

    // 2. Underpayment mismatch from gateway verify -> flags disputed, leaves bill pending!
    gatewayVerifyBehavior = async (ref) => ({
      verified: true,
      status: 'success',
      txRef: ref,
      amount: 100, // underpaid vs 420!
      currency: 'ETB',
      gatewayRef: 'CH-GW-PARTIAL',
    });

    const validSigForMismatch = crypto
      .createHmac('sha256', webhookSecret)
      .update(JSON.stringify({ ...webhookPayload, reference: 'CH-GW-PARTIAL' }))
      .digest('hex');

    const mismatchWebhook = await invokeApp(app, '/api/payments/chapa/webhook', {
      method: 'POST',
      headers: { 'chapa-signature': validSigForMismatch },
      body: { ...webhookPayload, reference: 'CH-GW-PARTIAL' },
    });
    assert.equal(mismatchWebhook.status, 200);
    assert.equal(mismatchWebhook.json.status, 'amount_mismatch');
    assert.equal((await paymentRepo.findOneBy({ id: payment.id }))?.status, 'disputed');
    assert.equal(billsMap.get('bill-1')?.status, 'pending');

    // Restore processing status & full gateway amount -> verified webhook settles bill atomically!
    await paymentRepo.update(payment.id, { status: 'processing', failureReason: null });
    gatewayVerifyBehavior = async (ref) => ({
      verified: true,
      status: 'success',
      txRef: ref,
      amount: 420,
      currency: 'ETB',
      gatewayRef: 'CH-GW-9988',
    });

    const validSig = crypto
      .createHmac('sha256', webhookSecret)
      .update(JSON.stringify(webhookPayload))
      .digest('hex');

    const goodWebhook = await invokeApp(app, '/api/payments/chapa/webhook', {
      method: 'POST',
      headers: { 'chapa-signature': validSig },
      body: webhookPayload,
    });
    assert.equal(goodWebhook.status, 200);
    assert.equal(goodWebhook.json.status, 'processed');
    assert.equal(goodWebhook.json.verified, true);
    assert.equal((await paymentRepo.findOneBy({ id: payment.id }))?.status, 'verified');
    assert.equal(billsMap.get('bill-1')?.status, 'paid');

    const notificationsCountAfterSettlement = emittedNotifications.length;

    // 3. Duplicate replay of identical webhook -> handled idempotently without duplicate notifications!
    const replayWebhook = await invokeApp(app, '/api/payments/chapa/webhook', {
      method: 'POST',
      headers: { 'chapa-signature': validSig },
      body: webhookPayload,
    });
    assert.equal(replayWebhook.status, 200);
    assert.equal(replayWebhook.json.duplicate, true);
    assert.equal(emittedNotifications.length, notificationsCountAfterSettlement);
  });

  it('supports refund bill-restoration, customer cancel, expiry sweeps, reconciliation & migration 005', async () => {
    // 1. Verify + Refund restores bill back to pending
    const init1 = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1' },
    });
    const p1Id = init1.json.payment.id;

    const verifyRes = await invokeApp(app, `/api/mobile/payments/${p1Id}/verify`, {
      method: 'POST',
      token: cust1Token,
    });
    assert.equal(verifyRes.status, 200);
    assert.equal(verifyRes.json.verified, true);
    assert.equal(billsMap.get('bill-1')?.status, 'paid');

    const refundRes = await invokeApp(app, `/api/admin/payments/${p1Id}/refund`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Duplicate charge reversal' },
    });
    assert.equal(refundRes.status, 200);
    assert.equal(refundRes.json.status, 'refunded');
    assert.equal(billsMap.get('bill-1')?.status, 'pending');

    // 2. Customer cancellation before verification
    const init2 = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1' },
    });
    const cancelRes = await invokeApp(app, `/api/mobile/payments/${init2.json.payment.id}/cancel`, {
      method: 'POST',
      token: cust1Token,
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.status, 'cancelled');

    // 3. Stale checkout expiry + Admin reconciliation summary
    const init3 = await invokeApp(app, '/api/mobile/payments/chapa/init', {
      method: 'POST',
      token: cust1Token,
      body: { billId: 'bill-1' },
    });
    await paymentRepo.update(init3.json.payment.id, {
      expiresAt: new Date(Date.now() - 60_000),
    });

    const reconRes = await invokeApp(app, '/api/admin/payments/reconciliation', {
      token: adminToken,
    });
    assert.equal(reconRes.status, 200);
    assert.equal(reconRes.json.totals.refunded, 1);
    assert.equal(reconRes.json.totals.expired, 1);

    // 4. Migration 005 cross-driver check
    for (const dbType of ['postgres', 'better-sqlite3'] as const) {
      const m5 = new PaymentsVerificationAndWebhooks1710000005000();
      const created: string[] = [];
      const mockQr: any = {
        connection: { options: { type: dbType } },
        hasTable: async (name: string) => name !== 'payment_webhook_events',
        hasColumn: async () => false,
        createTable: async (t: any) => created.push(t.name),
        dropTable: async () => undefined,
        addColumn: async () => undefined,
        getTable: async (name: string) => ({ name, indices: [] }),
        createIndex: async () => undefined,
      };
      await m5.up(mockQr);
      assert.deepEqual(created, ['payment_webhook_events']);
    }
  });
});
