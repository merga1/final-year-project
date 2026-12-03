import { Controller, Get, Post, Patch, Body, Param, UseGuards, Query, Headers, Optional } from '@nestjs/common';
import { SupportTicketsService } from './support-tickets.service';
import { IdempotencyService } from '../common/idempotency.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import {
  AdminCreateTicketDto,
  AdminUpdateTicketDto,
  CreateCustomerTicketDto,
  CustomerTicketDecisionDto,
  TechnicianTransitionDto,
} from './dto/ticket.dto';

@Controller()
export class SupportTicketsController {
  constructor(
    private readonly service: SupportTicketsService,
    @Optional() private readonly idempotency?: IdempotencyService,
  ) {}

  private once<T>(key: string | undefined, userId: string, scope: string, work: () => Promise<T>) {
    if (!this.idempotency || !key?.trim()) return work();
    return this.idempotency.run(key, userId, scope, work);
  }

  // ── Admin endpoints ───────────────────────────────────────────────────────────

  @Get('api/admin/support-tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll() {
    return this.service.findAll();
  }

  @Post('api/admin/support-tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  createAdminTicket(@Body() body: AdminCreateTicketDto) {
    return this.service.createAdminTicket(body);
  }

  @Get('api/admin/support-tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findOne(@Param('id') id: string) {
    return this.service.findOne(id);
  }

  @Patch('api/admin/support-tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  update(@Param('id') id: string, @Body() body: AdminUpdateTicketDto) {
    return this.service.update(id, body);
  }

  // ── Customer mobile endpoints ─────────────────────────────────────────────────

  @Get('api/mobile/support-tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getMobileTickets(@CurrentUser() user: any) {
    return this.service.findByCustomer(user.sub);
  }

  @Post('api/mobile/support-tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  createTicket(
    @CurrentUser() user: any,
    @Body() body: CreateCustomerTicketDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.once(idempotencyKey, user.sub, 'POST /api/mobile/support-tickets', () =>
      this.service.createCustomerTicket({
        ...body,
        customerId: user.sub,
        customerName: user.name,
      }),
    );
  }

  @Get('api/mobile/support-tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getCustomerTicket(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.findOneForCustomer(id, user.sub);
  }

  @Patch('api/mobile/support-tickets/:id/decision')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  decideInstallation(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: CustomerTicketDecisionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.once(idempotencyKey, user.sub, `PATCH /api/mobile/support-tickets/${id}/decision`, () =>
      this.service.customerDecideInstallation(id, user.sub, body.decision, body.notes),
    );
  }

  // ── Technician endpoints ──────────────────────────────────────────────────────

  @Get('api/technician/tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  getTechnicianTickets(@CurrentUser() user: any, @Query('status') status?: string) {
    return this.service.findByTechnician(user.technicianId ?? user.sub, status);
  }

  @Get('api/technician/tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  getTechnicianTicket(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.findOneForTechnician(id, user.technicianId ?? user.sub);
  }

  @Patch('api/technician/tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('technician')
  updateTechnicianTicket(
    @CurrentUser() user: any,
    @Param('id') id: string,
    @Body() body: TechnicianTransitionDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    const technicianId = user.technicianId ?? user.sub;
    return this.once(idempotencyKey, technicianId, `PATCH /api/technician/tickets/${id}`, () =>
      this.service.transitionForTechnician(id, technicianId, body),
    );
  }
}
