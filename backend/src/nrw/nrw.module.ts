import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NrwReport } from './nrw-report.entity';
import { WaterSource } from '../distribution/water-source.entity';
import { WaterSourceLog } from '../distribution/water-source-log.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { Bill } from '../billing/bill.entity';
import { Customer } from '../customers/customer.entity';
import { NrwService } from './nrw.service';
import { NrwController } from './nrw.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      NrwReport,
      WaterSource,
      WaterSourceLog,
      LeakReport,
      Bill,
      Customer,
    ]),
  ],
  controllers: [NrwController],
  providers: [NrwService],
  exports: [NrwService],
})
export class NrwModule {}
