import {
  Controller,
  Get,
  Post,
  Patch,
  Body,
  Param,
  UseGuards,
} from '@nestjs/common';
import { BillingService } from './billing.service';
import { UpdateBillDto } from './dto/update-bill.dto';
import {
  CreateBillAdjustmentDto,
  CreateBillDisputeDto,
  GenerateCustomerBillDto,
  ResolveBillDisputeDto,
  RunMonthlyBillingDto,
} from './dto/tariff-billing.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller()
export class BillingController {
  constructor(private readonly service: BillingService) {}

  @Get('api/admin/billing')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll() {
    return this.service.findAll();
  }

  @Get('api/admin/billing/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findOne(@Param('id') id: string) {
    return this.service.findOneWithDetails(id);
  }

  @Patch('api/admin/billing/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(@Param('id') id: string, @Body() body: UpdateBillDto) {
    return this.service.update(id, body);
  }

  @Post('api/admin/billing/run-monthly')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  runMonthly(@Body() body: RunMonthlyBillingDto) {
    return this.service.runMonthlyBilling(body);
  }

  @Post('api/admin/billing/generate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  generateForCustomer(@Body() body: GenerateCustomerBillDto) {
    return this.service.generateBillForCustomer(body);
  }

  @Post('api/admin/billing/mark-overdue')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async markOverdue() {
    const overdueMarkedCount = await this.service.markOverdueBills();
    return { success: true, overdueMarkedCount };
  }

  @Post('api/admin/billing/:id/adjustments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  addAdjustment(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: CreateBillAdjustmentDto,
  ) {
    return this.service.addAdjustment(id, body, user.sub);
  }

  @Get('api/admin/disputes')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  listAdminDisputes() {
    return this.service.listDisputes();
  }

  @Patch('api/admin/disputes/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  resolveDispute(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: ResolveBillDisputeDto,
  ) {
    return this.service.resolveDispute(id, user.sub, body);
  }

  @Get('api/mobile/bills')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getMobileBills(@CurrentUser() user: any) {
    return this.service.findByCustomer(user.sub);
  }

  @Post('api/mobile/bills/:id/disputes')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  createDispute(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: CreateBillDisputeDto,
  ) {
    return this.service.createDispute(id, user.sub, body.reason);
  }

  @Get('api/mobile/disputes')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  listCustomerDisputes(@CurrentUser() user: any) {
    return this.service.listDisputes(user.sub);
  }
}
