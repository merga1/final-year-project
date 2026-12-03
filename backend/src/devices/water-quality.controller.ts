import { Body, Controller, Get, Param, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsNumber, IsOptional, IsString } from 'class-validator';
import { WaterQualityService } from './water-quality.service';
import { WaterQualityParameter } from './water-quality-threshold.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

export class UpsertWaterQualityThresholdDto {
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @IsNumber() warningMin?: number | null;
  @IsOptional() @IsNumber() warningMax?: number | null;
  @IsOptional() @IsNumber() criticalMin?: number | null;
  @IsOptional() @IsNumber() criticalMax?: number | null;
  @IsOptional() @IsBoolean() isEnabled?: boolean;
}

@Controller('api/admin/water-quality')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class WaterQualityController {
  constructor(private readonly service: WaterQualityService) {}

  @Get('thresholds')
  getThresholds() {
    return this.service.getThresholds();
  }

  @Put('thresholds/:parameter')
  upsertThreshold(
    @Param('parameter') parameter: WaterQualityParameter,
    @Body() body: UpsertWaterQualityThresholdDto,
    @CurrentUser() user: any,
  ) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.service.upsertThreshold(parameter, body, actor);
  }
}
