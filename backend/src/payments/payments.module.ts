import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Payment } from './payment.entity';
import { PaymentWebhookEvent } from './payment-webhook-event.entity';
import { PaymentsService } from './payments.service';
import { PaymentsController } from './payments.controller';
import { ChapaGatewayService } from './chapa-gateway.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { BillingModule } from '../billing/billing.module';
import { CustomersModule } from '../customers/customers.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Payment, PaymentWebhookEvent]),
    NotificationsModule,
    BillingModule,
    CustomersModule,
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService, ChapaGatewayService],
  exports: [PaymentsService, ChapaGatewayService],
})
export class PaymentsModule {}
