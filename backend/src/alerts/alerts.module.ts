import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Alert } from './alert.entity';
import { AnomalyRule } from './anomaly-rule.entity';
import { Device } from '../devices/device.entity';
import { Customer } from '../customers/customer.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { AlertsService } from './alerts.service';
import { AlertsController } from './alerts.controller';
import { AnomalyService } from './anomaly.service';
import { AnomalyController } from './anomaly.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Alert,
      AnomalyRule,
      Device,
      Customer,
      DeviceReading,
      SupportTicket,
    ]),
  ],
  controllers: [AlertsController, AnomalyController],
  providers: [AlertsService, AnomalyService],
  exports: [AlertsService, AnomalyService],
})
export class AlertsModule {}
