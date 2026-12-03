import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Bill } from '../billing/bill.entity';
import { Payment } from '../payments/payment.entity';
import { Device } from '../devices/device.entity';
import { Alert } from '../alerts/alert.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { NrwReport } from '../nrw/nrw-report.entity';
import { LeakReport } from '../distribution/leak-report.entity';
import { Technician } from '../technicians/technician.entity';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Bill,
      Payment,
      Device,
      Alert,
      SupportTicket,
      DeviceReading,
      NrwReport,
      LeakReport,
      Technician,
    ]),
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
