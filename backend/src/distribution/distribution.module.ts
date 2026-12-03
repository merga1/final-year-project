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
import { DistributionService } from './distribution.service';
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
    ]),
  ],
  controllers: [DistributionController],
  providers: [DistributionService],
  exports: [DistributionService],
})
export class DistributionModule {}
