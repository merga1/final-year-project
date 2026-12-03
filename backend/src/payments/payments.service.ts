import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import * as crypto from 'crypto';
import { Payment, PaymentMethod } from './payment.entity';
import { PaymentWebhookEvent } from './payment-webhook-event.entity';
import { ChapaGatewayService } from './chapa-gateway.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BillingService } from '../billing/billing.service';
import { CustomersService } from '../customers/customers.service';
import { AuditService } from '../audit/audit.service';
import { CreateChapaPaymentDto, CreatePaymentDto } from './dto/payment.dto';

interface Payer {
  id: string;
  name: string;
  email?: string;
}

const CHECKOUT_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class PaymentsService {
  constructor(
    @InjectRepository(Payment)
    private readonly repo: Repository<Payment>,
    @InjectRepository(PaymentWebhookEvent)
    private readonly webhookRepo: Repository<PaymentWebhookEvent>,
    private readonly chapaGateway: ChapaGatewayService,
    private readonly notifications: NotificationsService,
    private readonly billing: BillingService,
    private readonly customers: CustomersService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  findByCustomer(customerId: string) {
    return this.repo.find({ where: { customerId }, order: { createdAt: 'DESC' } });
  }

  async findOne(id: string) {
    const payment = await this.repo.findOneBy({ id });
    if (!payment) throw new NotFoundException(`Payment ${id} not found`);
    return payment;
  }

  /**
   * Resolves authoritative charge amount. Referenced bills must belong to the
   * payer and must not already be paid or cancelled.
   */
  private async resolveAmount(payer: Payer, dto: { billId?: string; amount?: number }) {
    if (dto.billId) {
      const bill = await this.billing.findOne(dto.billId);
      if (bill.customerId !== payer.id) {
        throw new ForbiddenException('This bill belongs to another customer');
      }
      if (bill.status === 'paid') {
        throw new BadRequestException('This bill is already paid');
      }
      if (bill.status === 'cancelled') {
        throw new BadRequestException('Cancelled bills cannot be paid');
      }
      return bill.amountEtb;
    }
    if (!dto.amount) throw new BadRequestException('Provide a billId or an amount');
    return dto.amount;
  }

  private generateTxRef(prefix = 'AQ-CH'): string {
    return `${prefix}-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  }

  private async findByIdempotencyKey(customerId: string, idempotencyKey?: string) {
    if (!idempotencyKey?.trim()) return null;
    const existing = await this.repo.findOneBy({
      customerId,
      idempotencyKey: idempotencyKey.trim(),
    });
    if (!existing) return null;
    if (['failed', 'cancelled', 'expired'].includes(existing.status)) {
      return null;
    }
    return existing;
  }

  async createForCustomer(payer: Payer, dto: CreatePaymentDto) {
    const duplicate = await this.findByIdempotencyKey(payer.id, dto.idempotencyKey);
    if (duplicate) return duplicate;

    const amount = await this.resolveAmount(payer, dto);
    const method: PaymentMethod = dto.method ?? 'chapa';
    const txRef = dto.reference?.trim() || this.generateTxRef(method.toUpperCase());

    const payment = await this.repo.save(
      this.repo.create({
        billId: dto.billId ?? null,
        customerId: payer.id,
        customerName: payer.name,
        amount,
        expectedAmountEtb: amount,
        currency: 'ETB',
        method,
        status: 'pending',
        reference: txRef,
        txRef,
        idempotencyKey: dto.idempotencyKey?.trim() || null,
        expiresAt: new Date(Date.now() + CHECKOUT_TTL_MS),
      }),
    );

    await this.notifications.create({
      userId: payment.customerId,
      audience: 'customer',
      type: 'payment_pending',
      title: 'Payment submitted',
      message: `Your payment of ETB ${payment.amount.toFixed(2)} (${payment.reference}) is pending verification.`,
      relatedId: payment.id,
    });
    await this.notifications.notifyAdmins({
      type: 'payment_pending',
      title: 'Payment pending verification',
      message: `${payment.customerName} submitted ETB ${payment.amount.toFixed(2)} (${payment.reference}).`,
      relatedId: payment.id,
    });
    return payment;
  }

  /**
   * Initializes a Chapa payment (`pending` -> `processing` once gateway issues checkout URL).
   * Prevents duplicate active checkouts via `idempotencyKey` and checks bill ownership.
   */
  async createChapaPayment(payer: Payer, dto: CreateChapaPaymentDto) {
    const idempotentExisting = await this.findByIdempotencyKey(payer.id, dto.idempotencyKey);
    if (idempotentExisting) {
      return {
        payment: idempotentExisting,
        checkoutUrl: idempotentExisting.checkoutUrl,
        idempotent: true,
        message: idempotentExisting.checkoutUrl
          ? 'Continue in the secure Chapa checkout.'
          : 'Existing pending Chapa payment returned.',
      };
    }

    const amount = await this.resolveAmount(payer, dto);
    const txRef = dto.reference?.trim() || this.generateTxRef('AQ-CH');
    const customer = await this.customers.findOne(payer.id).catch(() => null);
    const email = payer.email || customer?.email || 'customer@aquasense.local';
    const nameParts = (payer.name || customer?.name || 'AquaSense Customer').trim().split(/\s+/);
    const firstName = customer?.firstName || nameParts[0] || 'Customer';
    const lastName = customer?.lastName || nameParts.slice(1).join(' ') || 'User';

    const payment = await this.repo.save(
      this.repo.create({
        billId: dto.billId ?? null,
        customerId: payer.id,
        customerName: payer.name,
        amount,
        expectedAmountEtb: amount,
        currency: 'ETB',
        method: 'chapa',
        status: 'pending',
        reference: txRef,
        txRef,
        idempotencyKey: dto.idempotencyKey?.trim() || null,
        expiresAt: new Date(Date.now() + CHECKOUT_TTL_MS),
      }),
    );

    let initResult: { configured: boolean; checkoutUrl: string | null; gatewayStatus: 'processing' | 'pending' };
    try {
      initResult = await this.chapaGateway.initializeTransaction({
        amount,
        currency: 'ETB',
        email,
        firstName,
        lastName,
        txRef,
        callbackUrl: process.env.CHAPA_CALLBACK_URL,
        returnUrl: dto.returnUrl || process.env.CHAPA_RETURN_URL,
        title: 'AquaSense Water Bill',
        description: `Payment ${txRef}`,
      });
    } catch (err: any) {
      await this.repo.update(payment.id, {
        status: 'failed',
        failureReason: err?.message || 'Chapa initialization failed',
      });
      throw err;
    }

    await this.repo.update(payment.id, {
      status: initResult.gatewayStatus,
      checkoutUrl: initResult.checkoutUrl,
    });
    const updatedPayment = await this.findOne(payment.id);

    await this.notifications.create({
      userId: updatedPayment.customerId,
      audience: 'customer',
      type: 'payment_pending',
      title: 'Payment started',
      message: `Your Chapa payment of ETB ${updatedPayment.amount.toFixed(2)} (${txRef}) is awaiting confirmation.`,
      relatedId: updatedPayment.id,
    });
    await this.notifications.notifyAdmins({
      type: 'payment_pending',
      title: 'Chapa payment initiated',
      message: `${updatedPayment.customerName} initiated a Chapa payment of ETB ${updatedPayment.amount.toFixed(2)}.`,
      relatedId: updatedPayment.id,
    });

    return {
      payment: updatedPayment,
      checkoutUrl: updatedPayment.checkoutUrl,
      message: updatedPayment.checkoutUrl
        ? 'Continue in the secure Chapa checkout.'
        : 'Chapa checkout is not configured in this environment. The payment was saved as pending.',
    };
  }

  /**
   * Verifies transaction status, txRef, currency, and expected amount directly
   * with Chapa before updating the bill to `paid`. Idempotent for already-settled payments.
   */
  async verifyPaymentTransaction(
    idOrTxRef: string,
    requester?: { id: string; role: string },
  ) {
    const payment =
      (await this.repo.findOneBy({ id: idOrTxRef })) ??
      (await this.repo.findOneBy({ txRef: idOrTxRef })) ??
      (await this.repo.findOneBy({ reference: idOrTxRef }));

    if (!payment) throw new NotFoundException(`Payment ${idOrTxRef} not found`);

    if (requester?.role === 'customer' && payment.customerId !== requester.id) {
      throw new ForbiddenException('You cannot access another customer payment');
    }

    if (payment.status === 'verified' || payment.status === 'paid') {
      return { payment, verified: true, idempotent: true, mismatch: false };
    }

    const txRef = payment.txRef || payment.reference;
    if (!txRef) {
      throw new BadRequestException('Payment has no transaction reference to verify');
    }

    const gw = await this.chapaGateway.verifyTransaction(txRef);
    const expectedAmount = Number(payment.expectedAmountEtb ?? payment.amount);
    const expectedCurrency = (payment.currency || 'ETB').toUpperCase();

    if (gw.txRef && gw.txRef !== txRef) {
      await this.repo.update(payment.id, {
        status: 'disputed',
        failureReason: `Transaction reference mismatch (${gw.txRef} vs ${txRef})`,
      });
      throw new ConflictException('Transaction reference mismatch during gateway verification');
    }

    if (gw.status === 'success') {
      if (gw.currency !== expectedCurrency || gw.amount + 0.01 < expectedAmount) {
        const reason = `Amount/currency mismatch: gateway paid ${gw.amount} ${gw.currency}, expected ${expectedAmount} ${expectedCurrency}`;
        await this.repo.update(payment.id, {
          status: 'disputed',
          paidAmountEtb: gw.amount,
          gatewayRef: gw.gatewayRef,
          failureReason: reason,
        });
        await this.notifications
          .notifyAdmins({
            type: 'payment_mismatch',
            title: `Payment mismatch flagged (${txRef})`,
            message: reason,
            relatedId: payment.id,
          })
          .catch(() => undefined);

        await this.audit?.record({
          actor: 'ChapaGateway',
          action: 'PAYMENT_AMOUNT_MISMATCH',
          category: 'PAYMENT',
          targetEntity: payment.id,
          details: reason,
          status: 'WARNING',
        });

        return {
          payment: await this.findOne(payment.id),
          verified: false,
          idempotent: false,
          mismatch: true,
          reason,
        };
      }

      // Atomic/idempotent guard: settle bill only if transitioning out of pre-verified state.
      const fresh = await this.findOne(payment.id);
      if (fresh.status === 'verified' || fresh.status === 'paid') {
        return { payment: fresh, verified: true, idempotent: true, mismatch: false };
      }

      const now = new Date();
      await this.repo.update(payment.id, {
        status: 'verified',
        paidAmountEtb: gw.amount,
        gatewayRef: gw.gatewayRef,
        verifiedAt: now,
        failureReason: null,
      });

      if (payment.billId) {
        await this.billing.update(payment.billId, { status: 'paid' }).catch(() => undefined);
      }

      const settled = await this.findOne(payment.id);
      await this.audit?.record({
        actor: requester ? `${requester.role}:${requester.id}` : 'ChapaWebhook',
        action: 'PAYMENT_VERIFIED',
        category: 'PAYMENT',
        targetEntity: settled.id,
        details: `Verified ETB ${Number(settled.paidAmountEtb ?? settled.amount).toFixed(2)} (txRef=${txRef}, billId=${settled.billId ?? 'none'})`,
        status: 'SUCCESS',
      });
      await this.notifications
        .create({
          userId: settled.customerId,
          audience: 'customer',
          type: 'payment_verified',
          title: 'Payment confirmed',
          message: `Your payment of ETB ${Number(settled.paidAmountEtb ?? settled.amount).toFixed(2)} (${txRef}) has been verified.`,
          relatedId: settled.id,
        })
        .catch(() => undefined);
      await this.notifications
        .notifyAdmins({
          type: 'payment_verified',
          title: `Payment verified (${txRef})`,
          message: `${settled.customerName} paid ETB ${Number(settled.paidAmountEtb ?? settled.amount).toFixed(2)}.`,
          relatedId: settled.id,
        })
        .catch(() => undefined);

      return { payment: settled, verified: true, idempotent: false, mismatch: false };
    }

    if (gw.status === 'failed' || gw.status === 'cancelled' || gw.status === 'expired') {
      await this.repo.update(payment.id, {
        status: gw.status,
        gatewayRef: gw.gatewayRef,
        failureReason: gw.failureReason ?? `Gateway reported ${gw.status}`,
      });
      return {
        payment: await this.findOne(payment.id),
        verified: false,
        idempotent: false,
        mismatch: false,
      };
    }

    return { payment, verified: false, idempotent: false, mismatch: false };
  }

  /**
   * Validates Chapa webhook HMAC signature, deduplicates repeated events,
   * and triggers authoritative server-side verification before marking bills paid.
   */
  async handleChapaWebhook(
    rawBody: Buffer | string | undefined,
    payload: Record<string, any>,
    headers: Record<string, any>,
  ) {
    const signatureValid = this.chapaGateway.verifyWebhookSignature(rawBody, payload, headers);
    const txRef = (payload?.tx_ref ?? payload?.trx_ref ?? payload?.reference ?? null)
      ? String(payload?.tx_ref ?? payload?.trx_ref ?? payload?.reference)
      : null;

    const digest = crypto
      .createHash('sha256')
      .update(rawBody ?? JSON.stringify(payload ?? {}))
      .digest('hex')
      .slice(0, 16);
    const eventKey = `${txRef ?? 'unknown'}:${payload?.status ?? 'event'}:${payload?.reference ?? digest}`;

    if (!signatureValid) {
      await this.webhookRepo
        .save(
          this.webhookRepo.create({
            provider: 'chapa',
            eventKey: `rejected:${Date.now()}:${digest}`,
            txRef,
            signatureValid: false,
            rawPayload: payload ?? null,
            processingStatus: 'rejected_signature',
            processedAt: new Date(),
          }),
        )
        .catch(() => undefined);
      throw new UnauthorizedException('Invalid Chapa webhook signature');
    }

    const existingEvent = await this.webhookRepo.findOneBy({
      provider: 'chapa',
      eventKey,
    });
    if (existingEvent) {
      return {
        received: true,
        duplicate: true,
        status: 'duplicate',
        txRef,
      };
    }

    if (!txRef) {
      await this.webhookRepo.save(
        this.webhookRepo.create({
          provider: 'chapa',
          eventKey,
          txRef: null,
          signatureValid: true,
          rawPayload: payload ?? null,
          processingStatus: 'ignored',
          processedAt: new Date(),
        }),
      );
      return { received: true, duplicate: false, status: 'ignored' };
    }

    const payment =
      (await this.repo.findOneBy({ txRef })) ??
      (await this.repo.findOneBy({ reference: txRef }));
    if (!payment) {
      await this.webhookRepo.save(
        this.webhookRepo.create({
          provider: 'chapa',
          eventKey,
          txRef,
          signatureValid: true,
          rawPayload: payload ?? null,
          processingStatus: 'ignored',
          processedAt: new Date(),
        }),
      );
      return { received: true, duplicate: false, status: 'ignored', txRef };
    }

    const verifyRes = await this.verifyPaymentTransaction(payment.id);
    const processingStatus = verifyRes.mismatch
      ? 'amount_mismatch'
      : verifyRes.idempotent
        ? 'duplicate'
        : 'processed';

    await this.webhookRepo.save(
      this.webhookRepo.create({
        provider: 'chapa',
        eventKey,
        txRef,
        signatureValid: true,
        rawPayload: payload ?? null,
        processingStatus,
        processedAt: new Date(),
      }),
    );

    return {
      received: true,
      duplicate: verifyRes.idempotent,
      status: processingStatus,
      verified: verifyRes.verified,
      paymentId: payment.id,
      txRef,
    };
  }

  async cancelForCustomer(paymentId: string, customerId: string) {
    const payment = await this.findOne(paymentId);
    if (payment.customerId !== customerId) {
      throw new ForbiddenException('You cannot cancel another customer payment');
    }
    if (!['pending', 'processing'].includes(payment.status)) {
      throw new BadRequestException(`Cannot cancel payment in status ${payment.status}`);
    }
    await this.repo.update(paymentId, {
      status: 'cancelled',
      failureReason: 'Cancelled by customer',
    });
    return this.findOne(paymentId);
  }

  async refundPayment(paymentId: string, reason = 'Refund processed by administrator') {
    const payment = await this.findOne(paymentId);
    if (!['verified', 'paid'].includes(payment.status)) {
      throw new BadRequestException('Only verified/paid payments can be refunded');
    }

    await this.repo.update(paymentId, {
      status: 'refunded',
      refundedAt: new Date(),
      failureReason: reason,
    });

    await this.audit?.record({
      actor: 'Admin',
      action: 'PAYMENT_REFUNDED',
      category: 'PAYMENT',
      targetEntity: paymentId,
      details: `Refunded ETB ${payment.amount.toFixed(2)} (txRef=${payment.txRef || payment.reference}): ${reason}`,
      status: 'WARNING',
    });

    if (payment.billId) {
      const bill = await this.billing.findOne(payment.billId).catch(() => null);
      if (bill && bill.status === 'paid') {
        const duePast = new Date(bill.graceUntil || bill.dueDate).getTime() < Date.now();
        await this.billing
          .update(bill.id, { status: duePast ? 'overdue' : 'pending' })
          .catch(() => undefined);
      }
    }

    await this.notifications
      .create({
        userId: payment.customerId,
        audience: 'customer',
        type: 'payment_refunded',
        title: 'Payment refunded',
        message: `Your payment of ETB ${payment.amount.toFixed(2)} (${payment.txRef || payment.reference}) has been refunded. ${reason}`,
        relatedId: payment.id,
      })
      .catch(() => undefined);

    return this.findOne(paymentId);
  }

  async markExpiredPayments(asOf = new Date()): Promise<number> {
    const open = await this.repo.find({
      where: { status: In(['pending', 'processing']) },
    });
    const nowMs = asOf.getTime();
    let count = 0;

    for (const p of open) {
      if (p.expiresAt && new Date(p.expiresAt).getTime() <= nowMs) {
        await this.repo.update(p.id, {
          status: 'expired',
          failureReason: 'Checkout session expired before verification',
        });
        count += 1;
      }
    }
    return count;
  }

  async getReconciliationSummary() {
    await this.markExpiredPayments();
    const [payments, webhooks] = await Promise.all([
      this.findAll(),
      this.webhookRepo.find({ order: { createdAt: 'DESC' }, take: 100 }),
    ]);

    return {
      totals: {
        total: payments.length,
        verified: payments.filter((p) => p.status === 'verified' || p.status === 'paid').length,
        processing: payments.filter((p) => p.status === 'processing').length,
        pending: payments.filter((p) => p.status === 'pending').length,
        failed: payments.filter((p) => p.status === 'failed').length,
        expired: payments.filter((p) => p.status === 'expired').length,
        refunded: payments.filter((p) => p.status === 'refunded').length,
        disputed: payments.filter((p) => p.status === 'disputed').length,
      },
      discrepancies: payments.filter((p) => p.status === 'disputed'),
      recentWebhooks: webhooks,
    };
  }

  countByStatus(status: string) {
    return this.repo.countBy({ status: status as any });
  }
}
