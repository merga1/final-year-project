import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { TariffService } from './tariff.service';
import { CreateTariffDto, UpdateTariffDto } from './dto/tariff-billing.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@Controller()
export class TariffController {
  constructor(private readonly service: TariffService) {}

  @Get('api/admin/tariffs')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll(@Query('activeOnly') activeOnly?: string) {
    return this.service.findAll(activeOnly !== 'true');
  }

  @Get('api/admin/tariffs/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Post('api/admin/tariffs')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  create(@Body() body: CreateTariffDto) {
    return this.service.create(body);
  }

  @Patch('api/admin/tariffs/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(@Param('id') id: string, @Body() body: UpdateTariffDto) {
    return this.service.update(id, body);
  }

  @Post('api/admin/tariffs/:id/deactivate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  deactivate(@Param('id') id: string) {
    return this.service.deactivate(id);
  }

  @Get('api/mobile/tariffs')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getActiveTariffsForMobile() {
    return this.service.findAll(false);
  }
}
