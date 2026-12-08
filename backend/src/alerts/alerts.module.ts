import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Alert } from './alert.entity';
import { AnomalyRule } from './anomaly-rule.entity';
import { Device } from '../devices/device.entity';
import { Customer } from '../customers/customer.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { DistributionPipeline } from '../distribution/distribution-pipeline.entity';
import { AlertsService } from './alerts.service';
import { AlertsController } from './alerts.controller';
import { AnomalyService } from './anomaly.service';
import { AnomalyController } from './anomaly.controller';
import { TechniciansModule } from '../technicians/technicians.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Alert,
      AnomalyRule,
      Device,
      Customer,
      DeviceReading,
      SupportTicket,
      LeakReport,
      DistributionPipeline,
    ]),
    TechniciansModule,
    NotificationsModule,
  ],
  controllers: [AlertsController, AnomalyController],
  providers: [AlertsService, AnomalyService],
  exports: [AlertsService, AnomalyService],
})
export class AlertsModule {}
