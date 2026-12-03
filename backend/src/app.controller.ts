import { Controller, Get, Patch, Param, Body, UseGuards } from '@nestjs/common';
import { AppService } from './app.service';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { Roles } from './auth/decorators/roles.decorator';
import { CurrentUser } from './auth/decorators/current-user.decorator';

@Controller()
export class AppController {
  constructor(private readonly appService: AppService) {}

  @Get()
  getRoot() {
    return this.appService.getHealth();
  }

  @Get('health')
  getHealth() {
    return this.appService.getHealth();
  }

  @Get('api/admin/overview')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  getAdminOverview() {
    return this.appService.getAdminOverview();
  }

  @Get('api/mobile/home')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getMobileHome(@CurrentUser() user: any) {
    return this.appService.getMobileHome(user.sub, user.meterId);
  }

  @Get('api/technician/home')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  getTechnicianHome(@CurrentUser() user: any) {
    return this.appService.getTechnicianHome(user.technicianId ?? user.sub);
  }

  @Get('api/technician/tickets/:id/device')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  getTechnicianDevice(@CurrentUser() user: any, @Param('id') ticketId: string) {
    return this.appService.getTechnicianDevice(ticketId, user.technicianId ?? user.sub);
  }

  @Patch('api/technician/tickets/:id/meter-location')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  setMeterLocation(
    @CurrentUser() user: any,
    @Param('id') ticketId: string,
    @Body() body: { latitude: number; longitude: number },
  ) {
    return this.appService.setMeterLocation(ticketId, user.technicianId ?? user.sub, body.latitude, body.longitude);
  }

  @Patch('api/technician/tickets/:id/activate-meter')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  activateTicketMeter(@CurrentUser() user: any, @Param('id') ticketId: string) {
    return this.appService.activateTicketMeter(ticketId, user.technicianId ?? user.sub);
  }
}
