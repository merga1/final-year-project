import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WaterSource } from './water-source.entity';
import { WaterSourceLog } from './water-source-log.entity';
import { Reservoir } from './reservoir.entity';
import { ReservoirLevelLog } from './reservoir-level-log.entity';
import { Pump } from './pump.entity';
import { PumpMaintenanceLog } from './pump-maintenance-log.entity';
import { DistributionPipeline } from './distribution-pipeline.entity';
import { LeakReport } from './leak-report.entity';
import { Device } from '../devices/device.entity';
import { AlertsModule } from '../alerts/alerts.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DistributionService } from './distribution.service';
import { RoadRoutingService } from './road-routing.service';
import { DistributionController } from './distribution.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      WaterSource,
      WaterSourceLog,
      Reservoir,
      ReservoirLevelLog,
      Pump,
      PumpMaintenanceLog,
      DistributionPipeline,
      LeakReport,
      Device,
    ]),
    AlertsModule,
    NotificationsModule,
  ],
  controllers: [DistributionController],
  providers: [DistributionService, RoadRoutingService],
  exports: [DistributionService, RoadRoutingService],
})
export class DistributionModule {}
