import {
  Controller,
  Get,
  Post,
  Patch,
  Param,
  Body,
  UseGuards,
  HttpCode,
  BadRequestException,
  Req,
} from '@nestjs/common';
import { DevicesService } from './devices.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { DeviceKeyGuard } from './device-key.guard';
import {
  AckValveCommandDto,
  CreateDeviceDto,
  ReadingDto,
  RecordLifecycleEventDto,
  RotateCredentialDto,
  ValveCommandDto,
} from './dto/device.dto';

@Controller()
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  // ── Customer ────────────────────────────────────────────────────────────────

  @Post('api/mobile/valve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  async toggleValve(@CurrentUser() user: any, @Body() body: ValveCommandDto) {
    if (!user.meterId) {
      throw new BadRequestException('No smart water meter assigned to this account');
    }
    const { command, valveState, requestedState } = await this.devicesService.setValve(
      user.sub,
      user.meterId,
      body.valveState,
      'customer',
    );
    return {
      success: true,
      commandId: command.id,
      status: command.status,
      pending: true,
      meterId: user.meterId,
      requestedState,
      valveState,
      executionTarget: command.executionTarget,
      expiresAt: command.expiresAt,
      message: `Valve command (${requestedState}) queued — awaiting device acknowledgement`,
    };
  }

  @Get('api/mobile/valve/commands/:commandId')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getCustomerCommandStatus(@CurrentUser() user: any, @Param('commandId') commandId: string) {
    return this.devicesService.getCommandForCustomer(commandId, user.sub);
  }

  // ── Admin ───────────────────────────────────────────────────────────────────

  @Get('api/admin/devices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll() {
    return this.devicesService.findAll();
  }

  @Post('api/admin/devices')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  create(@Body() body: CreateDeviceDto) {
    return this.devicesService.create(body);
  }

  @Get('api/admin/devices/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findOne(@Param('id') id: string) {
    return this.devicesService.resolveWithDetails(id);
  }

  @Get('api/admin/devices/:id/lifecycle')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  listLifecycle(@Param('id') id: string) {
    return this.devicesService.listLifecycleEvents(id);
  }

  @Post('api/admin/devices/:id/lifecycle')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  recordLifecycle(
    @Param('id') id: string,
    @Body() body: RecordLifecycleEventDto,
    @CurrentUser() user: any,
  ) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.devicesService.recordLifecycleEvent(id, body, actor);
  }

  @Post('api/admin/devices/:id/valve')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async adminQueueValve(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: ValveCommandDto,
  ) {
    const device = await this.devicesService.resolve(id);
    const { command, valveState, requestedState } = await this.devicesService.setValve(
      user.sub,
      device.meterId,
      body.valveState,
      'admin',
    );
    return {
      success: true,
      commandId: command.id,
      status: command.status,
      pending: true,
      meterId: device.meterId,
      requestedState,
      valveState,
      executionTarget: command.executionTarget,
      expiresAt: command.expiresAt,
    };
  }

  @Get('api/admin/devices/:id/commands')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  listDeviceCommands(@Param('id') id: string) {
    return this.devicesService.listCommandsForDevice(id);
  }

  @Post('api/admin/devices/commands/:commandId/retry')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  retryCommand(@Param('commandId') commandId: string) {
    return this.devicesService.retryValveCommand(commandId);
  }

  @Get('api/admin/devices/:id/credentials')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  listCredentials(@Param('id') id: string) {
    return this.devicesService.listCredentials(id);
  }

  @Post('api/admin/devices/:id/credentials/rotate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  rotateCredential(@Param('id') id: string, @Body() body: RotateCredentialDto) {
    return this.devicesService.provisionOrRotateCredential(id, Boolean(body?.isSimulated));
  }

  @Post('api/admin/devices/:id/credentials/revoke')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  revokeCredentials(@Param('id') id: string) {
    return this.devicesService.revokeCredentials(id);
  }

  @Patch('api/admin/devices/:id/activate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async activate(@Param('id') id: string) {
    const device = await this.devicesService.resolve(id);
    await this.devicesService.updateByMeterId(device.meterId, { connectivity: 'ONLINE' });
    return { success: true, message: 'Device activated', connectivity: 'ONLINE' };
  }

  @Patch('api/admin/devices/:id/deactivate')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  async deactivate(@Param('id') id: string) {
    const device = await this.devicesService.resolve(id);
    await this.devicesService.updateByMeterId(device.meterId, { connectivity: 'OFFLINE' });
    return { success: true, message: 'Device deactivated', connectivity: 'OFFLINE' };
  }

  // ── IoT meters (hardware & simulator) ───────────────────────────────────────

  /** Telemetry ingestion authenticated with per-device or fallback `x-device-key`. */
  @Post('api/devices/reading')
  @UseGuards(DeviceKeyGuard)
  @HttpCode(201)
  ingestReading(@Body() body: ReadingDto, @Req() req: any) {
    return this.devicesService.ingestReading(body, req.deviceAuth);
  }

  /** Hardware/simulator poll for pending valve commands. */
  @Get('api/devices/:meterId/commands/pending')
  @UseGuards(DeviceKeyGuard)
  async getPendingCommands(@Param('meterId') meterId: string) {
    const commands = await this.devicesService.getPendingCommandsForDevice(meterId);
    return { meterId, commands };
  }

  /** Hardware/simulator acknowledgement for a dispatched valve command. */
  @Post('api/devices/:meterId/commands/:commandId/ack')
  @UseGuards(DeviceKeyGuard)
  @HttpCode(200)
  acknowledgeCommand(
    @Param('meterId') meterId: string,
    @Param('commandId') commandId: string,
    @Body() body: AckValveCommandDto,
    @Req() req: any,
  ) {
    return this.devicesService.acknowledgeCommand(meterId, commandId, body, req.deviceAuth);
  }
}
