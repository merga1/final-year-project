import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { DistributionService } from './distribution.service';
import { LeakStatus } from './leak-report.entity';

@Controller('api/admin/distribution')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class DistributionController {
  constructor(private readonly service: DistributionService) {}

  @Get('overview')
  overview() {
    return this.service.getOverview();
  }

  // Sources
  @Get('sources')
  listSources() {
    return this.service.listSources();
  }

  @Get('sources/:id')
  getSource(@Param('id') id: string) {
    return this.service.getSource(id);
  }

  @Post('sources')
  createSource(@Body() body: any) {
    return this.service.createSource(body);
  }

  @Patch('sources/:id')
  updateSource(@Param('id') id: string, @Body() body: any) {
    return this.service.updateSource(id, body);
  }

  @Post('sources/:id/logs')
  addSourceLog(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.service.addSourceLog(id, body, req.user?.userId ?? req.user?.sub ?? null);
  }

  // Reservoirs
  @Get('reservoirs')
  listReservoirs() {
    return this.service.listReservoirs();
  }

  @Get('reservoirs/:id')
  getReservoir(@Param('id') id: string) {
    return this.service.getReservoir(id);
  }

  @Post('reservoirs')
  createReservoir(@Body() body: any) {
    return this.service.createReservoir(body);
  }

  @Patch('reservoirs/:id')
  updateReservoir(@Param('id') id: string, @Body() body: any) {
    return this.service.updateReservoir(id, body);
  }

  @Post('reservoirs/:id/levels')
  addReservoirLevel(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.service.addReservoirLevel(id, body, req.user?.userId ?? req.user?.sub ?? null);
  }

  // Pumps
  @Get('pumps')
  listPumps() {
    return this.service.listPumps();
  }

  @Get('pumps/:id')
  getPump(@Param('id') id: string) {
    return this.service.getPump(id);
  }

  @Post('pumps')
  createPump(@Body() body: any) {
    return this.service.createPump(body);
  }

  @Patch('pumps/:id')
  updatePump(@Param('id') id: string, @Body() body: any) {
    return this.service.updatePump(id, body);
  }

  @Post('pumps/:id/maintenance')
  addPumpMaintenance(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.service.addPumpMaintenance(id, body, req.user?.userId ?? req.user?.sub ?? null);
  }

  // Pipelines
  @Get('pipelines')
  listPipelines() {
    return this.service.listPipelines();
  }

  @Get('pipelines/:id')
  getPipeline(@Param('id') id: string) {
    return this.service.getPipeline(id);
  }

  @Post('pipelines')
  createPipeline(@Body() body: any) {
    return this.service.createPipeline(body);
  }

  @Post('pipelines/auto-route')
  autoRoutePipelines(@Body() body: any, @Req() req: any) {
    const actor = req.user?.email ?? req.user?.sub ?? 'Admin';
    return this.service.autoRouteNetwork(body ?? {}, actor);
  }

  @Post('pipelines/sync-network')
  syncRoutedNetwork(@Body() body: any, @Req() req: any) {
    const actor = req.user?.email ?? req.user?.sub ?? 'Admin';
    return this.service.syncRoutedNetwork(
      body?.segments ?? [],
      Boolean(body?.replaceAll),
      actor,
    );
  }

  @Patch('pipelines/:id')
  updatePipeline(@Param('id') id: string, @Body() body: any) {
    return this.service.updatePipeline(id, body);
  }

  // Leaks
  @Get('leaks')
  listLeaks(@Query('status') status?: LeakStatus) {
    return this.service.listLeaks(status);
  }

  @Get('leaks/:id')
  getLeak(@Param('id') id: string) {
    return this.service.getLeak(id);
  }

  @Post('leaks')
  createLeak(@Body() body: any, @Req() req: any) {
    return this.service.createLeak(body, req.user?.userId ?? req.user?.sub ?? null);
  }

  @Patch('leaks/:id')
  updateLeak(@Param('id') id: string, @Body() body: any) {
    return this.service.updateLeak(id, body);
  }
}
