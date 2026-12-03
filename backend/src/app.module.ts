import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { DatabaseModule } from './database/database.module';
import { AuthModule } from './auth/auth.module';
import { CustomersModule } from './customers/customers.module';
import { DevicesModule } from './devices/devices.module';
import { ReadingsModule } from './readings/readings.module';
import { BillingModule } from './billing/billing.module';
import { PaymentsModule } from './payments/payments.module';
import { AlertsModule } from './alerts/alerts.module';
import { SupportTicketsModule } from './support-tickets/support-tickets.module';
import { TechniciansModule } from './technicians/technicians.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AuditModule } from './audit/audit.module';
import { GisModule } from './gis/gis.module';
import { DistributionModule } from './distribution/distribution.module';
import { NrwModule } from './nrw/nrw.module';
import { InventoryModule } from './inventory/inventory.module';
import { ReportsModule } from './reports/reports.module';

@Module({
  imports: [
    DatabaseModule,
    AuthModule,
    CustomersModule,
    DevicesModule,
    ReadingsModule,
    BillingModule,
    PaymentsModule,
    AlertsModule,
    SupportTicketsModule,
    TechniciansModule,
    NotificationsModule,
    AuditModule,
    GisModule,
    DistributionModule,
    NrwModule,
    InventoryModule,
    ReportsModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
