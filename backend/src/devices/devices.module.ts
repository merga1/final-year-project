import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Device } from './device.entity';
import { MeterLifecycleEvent } from './meter-lifecycle-event.entity';
import { ValveCommand } from './valve-command.entity';
import { DeviceCredential } from './device-credential.entity';
import { WaterQualityThreshold } from './water-quality-threshold.entity';
import { Customer } from '../customers/customer.entity';
import { DeviceKeyGuard } from './device-key.guard';
import { DevicesService } from './devices.service';
import { WaterQualityService } from './water-quality.service';
import { DevicesController } from './devices.controller';
import { WaterQualityController } from './water-quality.controller';
import { ReadingsModule } from '../readings/readings.module';
import { AlertsModule } from '../alerts/alerts.module';
import { NotificationsModule } from '../notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Device,
      MeterLifecycleEvent,
      ValveCommand,
      DeviceCredential,
      WaterQualityThreshold,
      Customer,
    ]),
    ReadingsModule,
    AlertsModule,
    NotificationsModule,
  ],
  controllers: [DevicesController, WaterQualityController],
  providers: [DevicesService, WaterQualityService, DeviceKeyGuard],
  exports: [DevicesService, WaterQualityService, DeviceKeyGuard],
})
export class DevicesModule {}
