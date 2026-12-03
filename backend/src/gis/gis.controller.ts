import { BadRequestException, Controller, Get, Query, UseGuards } from '@nestjs/common';
import { GisService, GisOverviewQuery } from './gis.service';
import { Connectivity } from '../devices/device.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';

@Controller('api/admin/gis')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class GisController {
  constructor(private readonly service: GisService) {}

  @Get('overview')
  getOverview(
    @Query('zone') zone?: string,
    @Query('connectivity') connectivity?: Connectivity,
    @Query('onlyAlerts') onlyAlerts?: string,
    @Query('bbox') bboxRaw?: string,
  ) {
    const query: GisOverviewQuery = {};
    if (zone && zone.trim().toLowerCase() !== 'all') {
      query.zone = zone.trim();
    }
    if (connectivity && ['ONLINE', 'WARNING', 'OFFLINE'].includes(connectivity.toUpperCase())) {
      query.connectivity = connectivity.toUpperCase() as Connectivity;
    }
    if (onlyAlerts === 'true' || onlyAlerts === '1') {
      query.onlyAlerts = true;
    }
    if (bboxRaw) {
      const parts = bboxRaw.split(',').map((p) => Number(p.trim()));
      if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
        throw new BadRequestException('bbox must be "minLat,minLng,maxLat,maxLng"');
      }
      query.bbox = {
        minLat: Math.min(parts[0], parts[2]),
        minLng: Math.min(parts[1], parts[3]),
        maxLat: Math.max(parts[0], parts[2]),
        maxLng: Math.max(parts[1], parts[3]),
      };
    }
    return this.service.getOverview(query);
  }
}
