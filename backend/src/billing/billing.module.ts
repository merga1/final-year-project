import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Bill } from './bill.entity';
import { Tariff, TariffBlock } from './tariff.entity';
import { BillAdjustment } from './bill-adjustment.entity';
import { BillDispute } from './bill-dispute.entity';
import { MeterLifecycleEvent } from '../devices/meter-lifecycle-event.entity';
import { BillingService } from './billing.service';
import { TariffService } from './tariff.service';
import { BillingSchedulerService } from './billing-scheduler.service';
import { BillingController } from './billing.controller';
import { TariffController } from './tariff.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReadingsModule } from '../readings/readings.module';
import { CustomersModule } from '../customers/customers.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Bill, Tariff, TariffBlock, BillAdjustment, BillDispute, MeterLifecycleEvent]),
    NotificationsModule,
    ReadingsModule,
    CustomersModule,
  ],
  controllers: [BillingController, TariffController],
  providers: [BillingService, TariffService, BillingSchedulerService],
  exports: [BillingService, TariffService],
})
export class BillingModule {}
