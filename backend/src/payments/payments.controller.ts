import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  Req,
  Headers,
  HttpCode,
  UseGuards,
} from '@nestjs/common';
import { PaymentsService } from './payments.service';
import {
  CreateChapaPaymentDto,
  CreatePaymentDto,
  RefundPaymentDto,
} from './dto/payment.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@Controller()
export class PaymentsController {
  constructor(private readonly service: PaymentsService) {}

  // ── Admin & Reconciliation ──────────────────────────────────────────────────

  @Get('api/admin/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  findAll() {
    return this.service.findAll();
  }

  @Get('api/admin/payments/reconciliation')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  reconciliationSummary() {
    return this.service.getReconciliationSummary();
  }

  @Post('api/admin/payments/:id/reconcile')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @HttpCode(200)
  reconcilePayment(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.verifyPaymentTransaction(id, { id: user.sub, role: 'admin' });
  }

  @Post('api/admin/payments/:id/refund')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin')
  @HttpCode(200)
  refundPayment(@Param('id') id: string, @Body() body: RefundPaymentDto) {
    return this.service.refundPayment(id, body?.reason);
  }

  // ── Customer Mobile ─────────────────────────────────────────────────────────

  @Post('api/mobile/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  createPayment(@CurrentUser() user: any, @Body() body: CreatePaymentDto) {
    return this.service.createForCustomer({ id: user.sub, name: user.name, email: user.email }, body);
  }

  @Get('api/mobile/payments')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  getMobilePayments(@CurrentUser() user: any) {
    return this.service.findByCustomer(user.sub);
  }

  @Post('api/mobile/payments/chapa')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  createChapaPayment(@CurrentUser() user: any, @Body() body: CreateChapaPaymentDto) {
    return this.service.createChapaPayment({ id: user.sub, name: user.name, email: user.email }, body);
  }

  @Post('api/mobile/payments/chapa/init')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  initChapaPayment(@CurrentUser() user: any, @Body() body: CreateChapaPaymentDto) {
    return this.service.createChapaPayment({ id: user.sub, name: user.name, email: user.email }, body);
  }

  @Post('api/mobile/payments/:id/verify')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  @HttpCode(200)
  verifyCustomerPayment(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.verifyPaymentTransaction(id, { id: user.sub, role: 'customer' });
  }

  @Post('api/mobile/payments/:id/cancel')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('customer')
  @HttpCode(200)
  cancelCustomerPayment(@CurrentUser() user: any, @Param('id') id: string) {
    return this.service.cancelForCustomer(id, user.sub);
  }

  // ── Public Gateway Webhook (HMAC-SHA256 Authenticated) ─────────────────────

  @Post('api/payments/chapa/webhook')
  @HttpCode(200)
  chapaWebhook(
    @Req() req: any,
    @Body() body: Record<string, any>,
    @Headers() headers: Record<string, any>,
  ) {
    return this.service.handleChapaWebhook(req.rawBody, body, headers);
  }
}
