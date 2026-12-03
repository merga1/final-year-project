import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from './customer.entity';
import { SupportTicket } from '../support-tickets/support-ticket.entity';
import { Bill } from '../billing/bill.entity';
import { Alert } from '../alerts/alert.entity';
import { CustomersService } from './customers.service';
import { CustomersController } from './customers.controller';
import { DevicesModule } from '../devices/devices.module';

@Module({
  imports: [TypeOrmModule.forFeature([Customer, SupportTicket, Bill, Alert]), DevicesModule],
  controllers: [CustomersController],
  providers: [CustomersService],
  exports: [CustomersService],
})
export class CustomersModule {}
