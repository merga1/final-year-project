import { Controller, Post, Body, HttpCode, UseGuards, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthRateLimitGuard } from './guards/rate-limit.guard';
import { CurrentUser } from './decorators/current-user.decorator';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  LoginDto,
  LogoutDto,
  RefreshTokenDto,
  RegisterDto,
  RegisterMeterRequestDto,
  ResetPasswordDto,
} from './dto/auth.dto';

function extractClientMeta(req: any) {
  const forwarded = req?.headers?.['x-forwarded-for'];
  const ipAddress =
    (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim()) || req?.ip;
  return {
    userAgent: req?.headers?.['user-agent'],
    ipAddress,
  };
}

@Controller('auth')
export class AuthController {
  constructor(private readonly service: AuthService) {}

  /** Unified login for customers, technicians and admins. */
  @Post('login')
  @UseGuards(AuthRateLimitGuard)
  @HttpCode(200)
  login(@Body() body: LoginDto, @Req() req: any) {
    return this.service.login(body.email, body.password, body.role, extractClientMeta(req));
  }

  /** Rotate refresh token and issue a fresh access token. */
  @Post('refresh')
  @UseGuards(AuthRateLimitGuard)
  @HttpCode(200)
  refresh(@Body() body: RefreshTokenDto, @Req() req: any) {
    return this.service.refresh(body.refreshToken, extractClientMeta(req));
  }

  /** Revoke the current session token and/or provided refresh token. */
  @Post('logout')
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  logout(@CurrentUser() user: any, @Body() body: LogoutDto) {
    return this.service.logout(user?.sid, body?.refreshToken);
  }

  /** Revoke all active refresh/access sessions for the current user. */
  @Post('logout-all')
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  logoutAll(@CurrentUser() user: any) {
    return this.service.revokeAllSessions(user.sub);
  }

  @Post('forgot-password')
  @UseGuards(AuthRateLimitGuard)
  @HttpCode(200)
  forgotPassword(@Body() body: ForgotPasswordDto) {
    return this.service.forgotPassword(body.email);
  }

  @Post('reset-password')
  @UseGuards(AuthRateLimitGuard)
  @HttpCode(200)
  resetPassword(@Body() body: ResetPasswordDto) {
    return this.service.resetPassword(body.token, body.newPassword);
  }

  /** Customer self-registration (mobile app). */
  @Post('register')
  @UseGuards(AuthRateLimitGuard)
  register(@Body() body: RegisterDto, @Req() req: any) {
    return this.service.register(
      body.name,
      body.email,
      body.password,
      body.meterId,
      body.address,
      extractClientMeta(req),
    );
  }

  /** Register a customer and queue their water-meter request in one step. */
  @Post('register-meter-request')
  @UseGuards(AuthRateLimitGuard)
  registerMeterRequest(@Body() body: RegisterMeterRequestDto, @Req() req: any) {
    return this.service.registerMeterRequest(body, extractClientMeta(req));
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  @HttpCode(200)
  changePassword(@CurrentUser() user: any, @Body() body: ChangePasswordDto) {
    return this.service.changePassword(user.sub, user.role, body.oldPassword, body.newPassword);
  }
}
