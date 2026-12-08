import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { JwtStrategy } from './strategies/jwt.strategy';
import { AuthRateLimitGuard } from './guards/rate-limit.guard';
import { RefreshSession } from './refresh-session.entity';
import { PasswordResetToken } from './password-reset-token.entity';
import { CustomersModule } from '../customers/customers.module';
import { TechniciansModule } from '../technicians/technicians.module';
import { DevicesModule } from '../devices/devices.module';
import { SupportTicketsModule } from '../support-tickets/support-tickets.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../config/env';

@Module({
  imports: [
    PassportModule,
    TypeOrmModule.forFeature([RefreshSession, PasswordResetToken]),
    CustomersModule,
    TechniciansModule,
    DevicesModule,
    SupportTicketsModule,
    NotificationsModule,
    JwtModule.register({
      secret: getJwtSecret(),
      signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, JwtStrategy, AuthRateLimitGuard],
  exports: [AuthService, TypeOrmModule],
})
export class AuthModule {}
