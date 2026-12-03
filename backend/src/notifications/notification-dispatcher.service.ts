import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  NotificationDelivery,
  NotificationChannel,
} from './notification-delivery.entity';
import { NotificationPreference } from './notification-preference.entity';
import { NotificationAudience } from './notification.entity';

export interface ExternalDispatchPayload {
  userId: string;
  audience: NotificationAudience;
  channel: Exclude<NotificationChannel, 'in_app'>;
  recipient: string;
  title: string;
  message: string;
  type: string;
  relatedId?: string;
}

export interface ChannelSendResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
}

export type ChannelTransport = (
  payload: ExternalDispatchPayload,
) => Promise<ChannelSendResult>;

const URGENT_TYPES = new Set([
  'high_turbidity',
  'water_quality',
  'high_flow',
  'possible_leak',
  'valve_failed',
  'security_alert',
]);

function parseHhMmMinutes(hhmm?: string | null): number | null {
  if (!hhmm || !/^\d{2}:\d{2}$/.test(hhmm)) return null;
  const [hh, mm] = hhmm.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return hh * 60 + mm;
}

export function isWithinQuietHours(
  start?: string | null,
  end?: string | null,
  at = new Date(),
): boolean {
  const s = parseHhMmMinutes(start);
  const e = parseHhMmMinutes(end);
  if (s === null || e === null || s === e) return false;
  const nowMin = at.getUTCHours() * 60 + at.getUTCMinutes();
  if (s < e) {
    return nowMin >= s && nowMin < e;
  }
  return nowMin >= s || nowMin < e;
}

@Injectable()
export class NotificationDispatcherService {
  private readonly logger = new Logger(NotificationDispatcherService.name);
  private customTransport: ChannelTransport | null = null;

  constructor(
    @Optional()
    @InjectRepository(NotificationDelivery)
    private readonly deliveryRepo?: Repository<NotificationDelivery>,
  ) {}

  /** Allows tests or runtime bootstraps to plug in custom FCM/SMS/Email adapters cleanly. */
  setTransport(transport: ChannelTransport | null) {
    this.customTransport = transport;
  }

  private async invokeGateway(
    payload: ExternalDispatchPayload,
  ): Promise<ChannelSendResult> {
    if (this.customTransport) {
      return this.customTransport(payload);
    }

    const endpoint =
      payload.channel === 'push'
        ? process.env.FCM_WEBHOOK_URL?.trim()
        : payload.channel === 'sms'
          ? process.env.SMS_GATEWAY_URL?.trim()
          : process.env.EMAIL_WEBHOOK_URL?.trim();

    if (!endpoint) {
      // Gateway URL intentionally not configured -> simulated local stub receipt for non-prod testing.
      return {
        ok: true,
        providerRef: `stub_${payload.channel}_${Date.now()}`,
      };
    }

    const apiKey =
      payload.channel === 'push'
        ? process.env.FCM_SERVER_KEY?.trim()
        : payload.channel === 'sms'
          ? process.env.SMS_API_KEY?.trim()
          : process.env.EMAIL_API_KEY?.trim();

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        return {
          ok: false,
          error: `Gateway HTTP ${res.status}`,
        };
      }
      const data = await res.json().catch(() => ({}));
      return {
        ok: true,
        providerRef: data?.id ?? data?.messageId ?? `gw_${Date.now()}`,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message ?? 'Gateway network failure' };
    }
  }

  async dispatchExternalChannels(params: {
    notificationId: string | null;
    userId: string;
    audience: NotificationAudience;
    type: string;
    title: string;
    message: string;
    relatedId?: string;
    pref?: Partial<NotificationPreference> | null;
    email?: string | null;
    phone?: string | null;
    now?: Date;
  }): Promise<NotificationDelivery[]> {
    if (!this.deliveryRepo) return [];
    const pref = params.pref;
    if (!pref) return [];

    const now = params.now ?? new Date();
    const isUrgent = URGENT_TYPES.has((params.type ?? '').toLowerCase());
    const quiet =
      !isUrgent &&
      isWithinQuietHours(pref.quietHoursStart, pref.quietHoursEnd, now);

    const targets: Array<{
      channel: Exclude<NotificationChannel, 'in_app'>;
      enabled: boolean;
      recipient: string | null | undefined;
    }> = [
      {
        channel: 'push',
        enabled: Boolean(pref.pushEnabled),
        recipient: pref.devicePushToken,
      },
      {
        channel: 'sms',
        enabled: Boolean(pref.smsEnabled),
        recipient: params.phone,
      },
      {
        channel: 'email',
        enabled: Boolean(pref.emailEnabled),
        recipient: params.email,
      },
    ];

    const results: NotificationDelivery[] = [];
    for (const t of targets) {
      if (!t.enabled || !t.recipient) continue;

      if (quiet) {
        const skipped = await this.deliveryRepo.save(
          this.deliveryRepo.create({
            notificationId: params.notificationId,
            userId: params.userId,
            audience: params.audience,
            channel: t.channel,
            recipient: t.recipient,
            status: 'skipped',
            attempts: 0,
            lastError: 'Suppressed during configured quiet hours',
            payloadSnapshot: {
              type: params.type,
              title: params.title,
              message: params.message,
              relatedId: params.relatedId,
            },
          }),
        );
        results.push(skipped);
        continue;
      }

      const payload: ExternalDispatchPayload = {
        userId: params.userId,
        audience: params.audience,
        channel: t.channel,
        recipient: t.recipient,
        title: params.title,
        message: params.message,
        type: params.type,
        relatedId: params.relatedId,
      };

      const res = await this.invokeGateway(payload);
      const saved = await this.deliveryRepo.save(
        this.deliveryRepo.create({
          notificationId: params.notificationId,
          userId: params.userId,
          audience: params.audience,
          channel: t.channel,
          recipient: t.recipient,
          status: res.ok ? 'sent' : 'failed',
          providerRef: res.providerRef ?? null,
          attempts: 1,
          lastError: res.ok ? null : (res.error ?? 'Unknown error'),
          sentAt: res.ok ? new Date() : null,
          payloadSnapshot: {
            type: params.type,
            title: params.title,
            message: params.message,
            relatedId: params.relatedId,
          },
        }),
      );
      if (!res.ok) {
        this.logger.warn(
          `External ${t.channel} delivery failed for ${params.userId}: ${res.error}`,
        );
      }
      results.push(saved);
    }

    return results;
  }

  async listDeliveries(limit = 100) {
    if (!this.deliveryRepo) return [];
    return this.deliveryRepo.find({
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async retryDelivery(deliveryId: string) {
    if (!this.deliveryRepo) {
      throw new NotFoundException('Delivery repository unavailable');
    }
    const row = await this.deliveryRepo.findOneBy({ id: deliveryId });
    if (!row) throw new NotFoundException(`Delivery ${deliveryId} not found`);
    if (row.channel === 'in_app' || !row.recipient) {
      return row;
    }

    const snap = (row.payloadSnapshot ?? {}) as Record<string, any>;
    const res = await this.invokeGateway({
      userId: row.userId,
      audience: (row.audience as NotificationAudience) ?? 'customer',
      channel: row.channel,
      recipient: row.recipient,
      title: String(snap.title ?? 'AquaSense Notification'),
      message: String(snap.message ?? ''),
      type: String(snap.type ?? 'general'),
      relatedId: snap.relatedId,
    });

    await this.deliveryRepo.update(row.id, {
      attempts: (row.attempts || 0) + 1,
      status: res.ok ? 'sent' : 'failed',
      providerRef: res.ok ? (res.providerRef ?? row.providerRef) : row.providerRef,
      lastError: res.ok ? null : (res.error ?? 'Retry failed'),
      sentAt: res.ok ? new Date() : row.sentAt,
    });

    return this.deliveryRepo.findOneBy({ id: row.id });
  }
}
