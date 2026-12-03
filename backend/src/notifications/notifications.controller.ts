import { Body, Controller, Get, Optional, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { IsBoolean, IsNotEmpty, IsOptional, IsString, Matches, ValidateIf } from 'class-validator';
import { NotificationsService } from './notifications.service';
import { NotificationDispatcherService } from './notification-dispatcher.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { NotificationAudience } from './notification.entity';

export class UpdateNotificationPreferencesDto {
  @IsOptional() @IsBoolean() inAppEnabled?: boolean;
  @IsOptional() @IsBoolean() pushEnabled?: boolean;
  @IsOptional() @IsBoolean() smsEnabled?: boolean;
  @IsOptional() @IsBoolean() emailEnabled?: boolean;
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'quietHoursStart must use HH:MM 24-hour format',
  })
  quietHoursStart?: string | null;

  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsString()
  @Matches(/^([01]\d|2[0-3]):([0-5]\d)$/, {
    message: 'quietHoursEnd must use HH:MM 24-hour format',
  })
  quietHoursEnd?: string | null;
  @IsOptional() @IsString() devicePushToken?: string | null;
}

export class RegisterPushTokenDto {
  @IsNotEmpty() @IsString() devicePushToken: string;
}

@Controller()
@UseGuards(JwtAuthGuard)
export class NotificationsController {
  constructor(
    private readonly service: NotificationsService,
    @Optional() private readonly dispatcher?: NotificationDispatcherService,
  ) {}

  private resolveTarget(user: any): { userId: string; audience: NotificationAudience } {
    const audience: NotificationAudience =
      user.role === 'technician' ? 'technician' : user.role === 'admin' ? 'admin' : 'customer';
    const userId = user.role === 'technician' ? (user.technicianId ?? user.sub) : user.sub;
    return { userId, audience };
  }

  @Get('api/notifications')
  async list(@CurrentUser() user: any) {
    const { userId, audience } = this.resolveTarget(user);
    const [items, unread] = await Promise.all([
      this.service.findForUser(userId, audience),
      this.service.unreadCount(userId, audience),
    ]);
    return { items, unread };
  }

  @Get('api/notifications/preferences')
  getPreferences(@CurrentUser() user: any) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.getPreferences(userId, audience);
  }

  @Patch('api/notifications/preferences')
  patchPreferences(
    @CurrentUser() user: any,
    @Body() body: UpdateNotificationPreferencesDto,
  ) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.updatePreferences(userId, audience, body);
  }

  @Put('api/notifications/preferences')
  putPreferences(
    @CurrentUser() user: any,
    @Body() body: UpdateNotificationPreferencesDto,
  ) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.updatePreferences(userId, audience, body);
  }

  @Post('api/notifications/push-token')
  registerPushToken(
    @CurrentUser() user: any,
    @Body() body: RegisterPushTokenDto,
  ) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.updatePreferences(userId, audience, {
      pushEnabled: true,
      devicePushToken: body.devicePushToken,
    });
  }

  @Patch('api/notifications/:id/read')
  markRead(@CurrentUser() user: any, @Param('id') id: string) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.markRead(id, userId, audience);
  }

  @Patch('api/notifications/read-all')
  markAllRead(@CurrentUser() user: any) {
    const { userId, audience } = this.resolveTarget(user);
    return this.service.markAllRead(userId, audience);
  }

  @Get('api/admin/notifications/deliveries')
  @UseGuards(RolesGuard)
  @Roles('admin')
  listDeliveries(@Query('limit') limit?: string) {
    return this.dispatcher?.listDeliveries(Number(limit) || 100) ?? [];
  }

  @Post('api/admin/notifications/deliveries/:id/retry')
  @UseGuards(RolesGuard)
  @Roles('admin')
  retryDelivery(@Param('id') id: string) {
    return this.dispatcher?.retryDelivery(id);
  }
}
