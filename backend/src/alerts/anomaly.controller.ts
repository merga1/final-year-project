import { Body, Controller, Delete, Get, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString } from 'class-validator';
import { AnomalyService } from './anomaly.service';
import { AnomalyRuleSeverity, AnomalyRuleType } from './anomaly-rule.entity';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

export class UpsertAnomalyRuleDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() customerCategory?: string | null;
  @IsOptional()
  @IsIn([
    'daily_spike',
    'inactive_hours_flow',
    'night_consumption',
    'continuous_flow_duration',
    'sudden_surge',
    'suspicious_reading',
  ])
  ruleType?: AnomalyRuleType;
  @IsOptional() @IsObject() config?: Record<string, any>;
  @IsOptional() @IsIn(['info', 'warning', 'critical']) severity?: AnomalyRuleSeverity;
  @IsOptional() @IsBoolean() isEnabled?: boolean;
}

@Controller('api/admin/anomaly-rules')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles('admin')
export class AnomalyController {
  constructor(private readonly service: AnomalyService) {}

  @Get()
  listRules() {
    return this.service.listRules();
  }

  @Post()
  createOrUpdate(@Body() body: UpsertAnomalyRuleDto, @CurrentUser() user: any) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.service.upsertRule(body.code ?? '', body, actor);
  }

  @Put(':code')
  putRule(@Param('code') code: string, @Body() body: UpsertAnomalyRuleDto, @CurrentUser() user: any) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.service.upsertRule(code, body, actor);
  }

  @Patch(':code')
  patchRule(@Param('code') code: string, @Body() body: UpsertAnomalyRuleDto, @CurrentUser() user: any) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.service.upsertRule(code, body, actor);
  }

  @Delete(':codeOrId')
  removeRule(@Param('codeOrId') codeOrId: string, @CurrentUser() user: any) {
    const actor = user?.name ? `${user.name} (${user.email})` : user?.email ?? 'Admin';
    return this.service.deleteRule(codeOrId, actor);
  }
}
