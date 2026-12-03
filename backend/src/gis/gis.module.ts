import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Device } from '../devices/device.entity';
import { DeviceReading } from '../readings/device-reading.entity';
import { Customer } from '../customers/customer.entity';
import { Alert } from '../alerts/alert.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Technician } from '../technicians/technician.entity';
import { DistributionModule } from '../distribution/distribution.module';
import { GisController } from './gis.controller';
import { GisService } from './gis.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Device,
      DeviceReading,
      Customer,
      Alert,
      SupportTicket,
      Technician,
    ]),
    DistributionModule,
  ],
  controllers: [GisController],
  providers: [GisService],
  exports: [GisService],
})
export class GisModule {}
