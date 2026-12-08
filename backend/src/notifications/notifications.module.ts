import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Notification } from './notification.entity';
import { NotificationPreference } from './notification-preference.entity';
import { NotificationDelivery } from './notification-delivery.entity';
import { Customer } from '../customers/customer.entity';
import { Technician } from '../technicians/technician.entity';
import { NotificationsService } from './notifications.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { EmailSenderService } from './email-sender.service';
import { NotificationsController } from './notifications.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Notification,
      NotificationPreference,
      NotificationDelivery,
      Customer,
      Technician,
    ]),
  ],
  controllers: [NotificationsController],
  providers: [NotificationsService, NotificationDispatcherService, EmailSenderService],
  exports: [NotificationsService, NotificationDispatcherService, EmailSenderService],
})
export class NotificationsModule {}
