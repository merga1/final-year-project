import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsOptional, IsString } from 'class-validator';
import { AlertsService } from './alerts.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

export class EscalateAlertDto {
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() issue?: string;
  @IsOptional() @IsString() subject?: string;
  @IsOptional() @IsString() description?: string;
  @IsOptional() @IsIn(['High', 'Medium', 'Low']) priority?: 'High' | 'Medium' | 'Low';
  @IsOptional() @IsString() technicianId?: string | null;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() autoAcknowledge?: boolean;
}

@Controller()
export class AlertsController {
  constructor(private readonly service: AlertsService) {}

  @Get('api/admin/alerts')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll() {
    return this.service.findAll();
  }

  @Patch('api/admin/alerts/:id/acknowledge')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  acknowledge(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.acknowledge(id, user.name ?? user.email);
  }

  @Post('api/admin/alerts/:id/acknowledge')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  acknowledgePost(@Param('id') id: string, @CurrentUser() user: any) {
    return this.service.acknowledge(id, user.name ?? user.email);
  }

  @Post('api/admin/alerts/:id/escalate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  escalate(
    @Param('id') id: string,
    @Body() body: EscalateAlertDto,
    @CurrentUser() user: any,
  ) {
    return this.service.escalate(id, user.name ?? user.email, body);
  }

  @Get('api/mobile/alerts')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getCustomerAlerts(@CurrentUser() user: any) {
    return this.service.findForCustomer(user.sub, user.meterId);
  }
}
