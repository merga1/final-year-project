import { Body, Controller, Get, Post, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { NrwService } from './nrw.service';
import { NrwPeriodType } from './nrw-report.entity';
import { calculateWaterBalance } from './nrw-formula';

@Controller('api/admin/nrw')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class NrwController {
  constructor(private readonly service: NrwService) {}

  @Get('reports')
  listReports(
    @Query('periodType') periodType?: NrwPeriodType,
    @Query('periodKey') periodKey?: string,
    @Query('operationalZone') operationalZone?: string,
  ) {
    return this.service.listReports({ periodType, periodKey, operationalZone });
  }

  @Get('trends')
  trends(
    @Query('periodType') periodType?: NrwPeriodType,
    @Query('limit') limit?: string,
  ) {
    return this.service.getTrends(periodType ?? 'monthly', limit ? Number(limit) : 12);
  }

  @Get('hotspots')
  hotspots(@Query('periodKey') periodKey?: string) {
    return this.service.getHotspots(periodKey);
  }

  /** Preview formula without persisting — used by admin UI for live parity checks. */
  @Post('preview')
  preview(
    @Body()
    body: {
      systemInputLiters: number;
      billedAuthorizedLiters: number;
      unbilledAuthorizedLiters?: number;
      physicalLossesEstimateLiters?: number;
    },
  ) {
    return calculateWaterBalance({
      systemInputLiters: body.systemInputLiters,
      billedAuthorizedLiters: body.billedAuthorizedLiters,
      unbilledAuthorizedLiters: body.unbilledAuthorizedLiters ?? 0,
      physicalLossesEstimateLiters: body.physicalLossesEstimateLiters ?? 0,
    });
  }

  @Post('calculate')
  calculate(@Body() body: any, @Req() req: any) {
    return this.service.calculate(body, req.user?.userId ?? req.user?.sub ?? null);
  }
}
