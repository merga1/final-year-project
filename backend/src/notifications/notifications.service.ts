import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Notification, NotificationAudience } from './notification.entity';
import { NotificationPreference } from './notification-preference.entity';
import { NotificationDelivery } from './notification-delivery.entity';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { Customer } from '../customers/customer.entity';
import { Technician } from '../technicians/technician.entity';

export interface UpdateNotificationPreferencesInput {
  inAppEnabled?: boolean;
  pushEnabled?: boolean;
  smsEnabled?: boolean;
  emailEnabled?: boolean;
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
  devicePushToken?: string | null;
}

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    @InjectRepository(Notification)
    private readonly repo: Repository<Notification>,
    @InjectRepository(Customer)
    private readonly customerRepo: Repository<Customer>,
    @Optional()
    @InjectRepository(NotificationPreference)
    private readonly prefRepo?: Repository<NotificationPreference>,
    @Optional()
    @InjectRepository(NotificationDelivery)
    private readonly deliveryRepo?: Repository<NotificationDelivery>,
    @Optional()
    @InjectRepository(Technician)
    private readonly techRepo?: Repository<Technician>,
    @Optional()
    private readonly dispatcher?: NotificationDispatcherService,
  ) {}

  findForUser(userId: string, audience?: NotificationAudience) {
    return this.repo.find({
      where: { userId, ...(audience ? { audience } : {}) },
      order: { createdAt: 'DESC' },
      take: 100,
    });
  }

  unreadCount(userId: string, audience?: NotificationAudience) {
    return this.repo.count({ where: { userId, read: false, ...(audience ? { audience } : {}) } });
  }

  async getPreferences(userId: string, role: NotificationAudience) {
    if (!this.prefRepo) {
      return {
        userId,
        role,
        inAppEnabled: true,
        pushEnabled: true,
        smsEnabled: false,
        emailEnabled: false,
        quietHoursStart: null,
        quietHoursEnd: null,
        devicePushToken: null,
      };
    }
    const existing = await this.prefRepo.findOneBy({ userId, role });
    if (existing) return existing;
    return {
      userId,
      role,
      inAppEnabled: true,
      pushEnabled: true,
      smsEnabled: false,
      emailEnabled: false,
      quietHoursStart: null,
      quietHoursEnd: null,
      devicePushToken: null,
    };
  }

  async updatePreferences(
    userId: string,
    role: NotificationAudience,
    input: UpdateNotificationPreferencesInput,
  ) {
    if (!this.prefRepo) {
      throw new BadRequestException('Notification preferences storage unavailable');
    }
    for (const [label, val] of [
      ['quietHoursStart', input.quietHoursStart],
      ['quietHoursEnd', input.quietHoursEnd],
    ] as const) {
      // Require real clock times (00–23 : 00–59), not just digit shape like "25:99".
      if (val != null && val !== '' && !/^([01]\d|2[0-3]):([0-5]\d)$/.test(val)) {
        throw new BadRequestException(`${label} must use HH:MM 24-hour format`);
      }
    }

    const existing = await this.prefRepo.findOneBy({ userId, role });
    const row = existing
      ? Object.assign(existing, {
          ...(input.inAppEnabled !== undefined ? { inAppEnabled: input.inAppEnabled } : {}),
          ...(input.pushEnabled !== undefined ? { pushEnabled: input.pushEnabled } : {}),
          ...(input.smsEnabled !== undefined ? { smsEnabled: input.smsEnabled } : {}),
          ...(input.emailEnabled !== undefined ? { emailEnabled: input.emailEnabled } : {}),
          ...(input.quietHoursStart !== undefined ? { quietHoursStart: input.quietHoursStart || null } : {}),
          ...(input.quietHoursEnd !== undefined ? { quietHoursEnd: input.quietHoursEnd || null } : {}),
          ...(input.devicePushToken !== undefined ? { devicePushToken: input.devicePushToken || null } : {}),
        })
      : this.prefRepo.create({
          userId,
          role,
          inAppEnabled: input.inAppEnabled ?? true,
          pushEnabled: input.pushEnabled ?? true,
          smsEnabled: input.smsEnabled ?? false,
          emailEnabled: input.emailEnabled ?? false,
          quietHoursStart: input.quietHoursStart || null,
          quietHoursEnd: input.quietHoursEnd || null,
          devicePushToken: input.devicePushToken || null,
        });
    return this.prefRepo.save(row);
  }

  /** A failed notification must never break the business action that triggered it, so errors are logged, not thrown. */
  async create(data: Partial<Notification>, options?: { dispatchNow?: Date }) {
    try {
      const userId = data.userId;
      const audience: NotificationAudience = data.audience ?? 'customer';
      const pref = userId ? await this.getPreferences(userId, audience) : null;

      let saved: Notification | null = null;
      if (!pref || pref.inAppEnabled !== false) {
        saved = await this.repo.save(this.repo.create(data));
        if (this.deliveryRepo && saved) {
          await this.deliveryRepo.save(
            this.deliveryRepo.create({
              notificationId: saved.id,
              userId: saved.userId,
              audience: saved.audience,
              channel: 'in_app',
              recipient: saved.userId,
              status: 'sent',
              attempts: 1,
              sentAt: new Date(),
            }),
          );
        }
      }

      if (this.dispatcher && userId && pref) {
        let email: string | null = null;
        let phone: string | null = null;
        if (pref.emailEnabled || pref.smsEnabled) {
          if (audience === 'technician' && this.techRepo) {
            const tech = await this.techRepo.findOneBy({ id: userId }).catch(() => null);
            email = tech?.email ?? null;
            phone = tech?.phone ?? null;
          } else {
            const cust = await this.customerRepo.findOneBy({ id: userId }).catch(() => null);
            email = cust?.email ?? null;
            phone = cust?.phone ?? null;
          }
        }
        await this.dispatcher.dispatchExternalChannels({
          notificationId: saved?.id ?? null,
          userId,
          audience,
          type: data.type ?? 'general',
          title: data.title ?? 'AquaSense Notification',
          message: data.message ?? '',
          relatedId: data.relatedId,
          pref,
          email,
          phone,
          now: options?.dispatchNow,
        });
      }

      return saved;
    } catch (err: any) {
      this.logger.warn(`Could not save notification: ${err?.message ?? err}`);
      return null;
    }
  }

  /** Dispatches a notification to every administrator account without failing the caller. */
  async notifyAdmins(data: {
    type: string;
    title: string;
    message: string;
    relatedId?: string;
  }) {
    try {
      const admins = await this.customerRepo.find({ where: { role: 'admin' } });
      if (!admins.length) return [];
      const rows = admins.map((admin) =>
        this.repo.create({
          userId: admin.id,
          audience: 'admin',
          type: data.type,
          title: data.title,
          message: data.message,
          relatedId: data.relatedId,
        }),
      );
      return await this.repo.save(rows);
    } catch (err: any) {
      this.logger.warn(`Could not notify admins: ${err?.message ?? err}`);
      return [];
    }
  }

  async markRead(id: string, userId: string, audience?: NotificationAudience) {
    const notification = await this.repo.findOneBy({
      id,
      userId,
      ...(audience ? { audience } : {}),
    });
    if (!notification) throw new NotFoundException('Notification not found');
    notification.read = true;
    return this.repo.save(notification);
  }

  async markAllRead(userId: string, audience?: NotificationAudience) {
    await this.repo.update(
      { userId, read: false, ...(audience ? { audience } : {}) },
      { read: true },
    );
    return { success: true };
  }
}
