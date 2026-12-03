import {
  BadRequestException,
  Controller,
  Get,
  Param,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { ExportFormat, ReportType, ReportsService } from './reports.service';

@Controller('api/admin/reports')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class ReportsController {
  constructor(private readonly service: ReportsService) {}

  @Get('executive-kpis')
  executiveKpis() {
    return this.service.getExecutiveKpis();
  }

  @Get(':type/export')
  async export(
    @Param('type') type: string,
    @Query('format') format: string = 'csv',
    @Query('periodKey') periodKey: string | undefined,
    @Res() res: Response,
  ) {
    const allowedTypes: ReportType[] = [
      'financial',
      'nrw',
      'consumption',
      'water_quality',
      'technician_sla',
    ];
    if (!allowedTypes.includes(type as ReportType)) {
      throw new BadRequestException(
        `type must be one of: ${allowedTypes.join(', ')}`,
      );
    }
    const fmt = (format || 'csv').toLowerCase() as ExportFormat;
    if (!['csv', 'xlsx', 'pdf'].includes(fmt)) {
      throw new BadRequestException('format must be csv, xlsx, or pdf');
    }

    const file = await this.service.exportReport(type as ReportType, fmt, periodKey);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.body);
  }
}
