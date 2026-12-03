import { Injectable, BadGatewayException, Logger } from '@nestjs/common';
import * as crypto from 'crypto';

export interface ChapaInitParams {
  amount: number;
  currency: string;
  email: string;
  firstName: string;
  lastName: string;
  txRef: string;
  callbackUrl?: string;
  returnUrl?: string;
  title?: string;
  description?: string;
}

export interface ChapaInitResult {
  configured: boolean;
  checkoutUrl: string | null;
  gatewayStatus: 'processing' | 'pending';
  raw?: any;
}

export interface ChapaVerifyResult {
  verified: boolean;
  status: 'success' | 'failed' | 'pending' | 'cancelled' | 'expired';
  txRef: string;
  amount: number;
  currency: string;
  gatewayRef: string | null;
  failureReason?: string;
  raw?: any;
}

const cleanEnv = (v?: string) => v?.replace(/^\uFEFF/, '').trim() || undefined;

@Injectable()
export class ChapaGatewayService {
  private readonly logger = new Logger(ChapaGatewayService.name);
  private readonly apiBase = cleanEnv(process.env.CHAPA_API_URL) || 'https://api.chapa.co/v1';

  isConfigured(): boolean {
    return Boolean(cleanEnv(process.env.CHAPA_SECRET_KEY));
  }

  getWebhookSecret(): string | undefined {
    return cleanEnv(process.env.CHAPA_WEBHOOK_SECRET) ?? cleanEnv(process.env.CHAPA_SECRET_KEY);
  }

  /** Verifies HMAC-SHA256 signature sent by Chapa in `Chapa-Signature` or `x-chapa-signature`. */
  verifyWebhookSignature(rawBody: Buffer | string | undefined, payload: any, headers: Record<string, any>): boolean {
    const secret = this.getWebhookSecret();
    if (!secret) {
      return false;
    }

    const headerSigRaw =
      headers['chapa-signature'] ??
      headers['x-chapa-signature'] ??
      headers['Chapa-Signature'];
    const providedSig = (Array.isArray(headerSigRaw) ? headerSigRaw[0] : headerSigRaw)?.trim();
    if (!providedSig) {
      return false;
    }

    const message =
      rawBody !== undefined
        ? rawBody
        : JSON.stringify(payload ?? {});

    const expectedHex = crypto
      .createHmac('sha256', secret)
      .update(message)
      .digest('hex');

    const a = Buffer.from(providedSig.toLowerCase(), 'utf8');
    const b = Buffer.from(expectedHex.toLowerCase(), 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  async initializeTransaction(params: ChapaInitParams): Promise<ChapaInitResult> {
    const secretKey = cleanEnv(process.env.CHAPA_SECRET_KEY);
    if (!secretKey) {
      const staticUrl = cleanEnv(process.env.CHAPA_CHECKOUT_URL) ?? null;
      return {
        configured: false,
        checkoutUrl: staticUrl,
        gatewayStatus: staticUrl ? 'processing' : 'pending',
      };
    }

    const res = await fetch(`${this.apiBase}/transaction/initialize`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: params.amount.toFixed(2),
        currency: params.currency || 'ETB',
        email: params.email,
        first_name: params.firstName,
        last_name: params.lastName,
        tx_ref: params.txRef,
        ...(params.callbackUrl ? { callback_url: params.callbackUrl } : {}),
        ...(params.returnUrl ? { return_url: params.returnUrl } : {}),
        customization: {
          title: params.title || 'AquaSense Water Bill',
          description: params.description || `Bill payment ${params.txRef}`,
        },
      }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.status !== 'success' || !data?.data?.checkout_url) {
      this.logger.warn(`Chapa initialize failed for ${params.txRef}: HTTP ${res.status}`);
      throw new BadGatewayException(data?.message || 'Chapa payment initialization failed');
    }

    return {
      configured: true,
      checkoutUrl: data.data.checkout_url,
      gatewayStatus: 'processing',
      raw: data,
    };
  }

  async verifyTransaction(txRef: string): Promise<ChapaVerifyResult> {
    const secretKey = cleanEnv(process.env.CHAPA_SECRET_KEY);
    if (!secretKey) {
      throw new BadGatewayException(
        'Chapa gateway secret is not configured for server-side verification.',
      );
    }

    const res = await fetch(`${this.apiBase}/transaction/verify/${encodeURIComponent(txRef)}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
    });

    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new BadGatewayException(body?.message || `Chapa verification failed (${res.status})`);
    }

    const d = body?.data ?? {};
    const gwStatus = String(d.status ?? body?.status ?? '').toLowerCase();

    let status: ChapaVerifyResult['status'] = 'pending';
    if (gwStatus === 'success') status = 'success';
    else if (gwStatus === 'failed' || gwStatus === 'declined') status = 'failed';
    else if (gwStatus === 'cancelled' || gwStatus === 'canceled') status = 'cancelled';
    else if (gwStatus === 'expired') status = 'expired';

    return {
      verified: status === 'success',
      status,
      txRef: String(d.tx_ref ?? txRef),
      amount: Number(d.amount ?? 0),
      currency: String(d.currency ?? 'ETB').toUpperCase(),
      gatewayRef: d.reference ? String(d.reference) : null,
      failureReason: status !== 'success' ? String(body?.message || d.status || 'Not paid') : undefined,
      raw: body,
    };
  }
}
