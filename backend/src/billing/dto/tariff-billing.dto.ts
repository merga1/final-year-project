import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';

export class TariffBlockInputDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  blockOrder?: number;

  @IsNumber()
  @Min(0)
  minLiters: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  maxLiters?: number | null;

  @IsNumber()
  @Min(0)
  ratePerUnitEtb: number;

  @IsOptional()
  @IsNumber()
  @Min(1)
  unitSizeLiters?: number;
}

export class CreateTariffDto {
  @IsNotEmpty()
  @IsString()
  name: string;

  @IsNotEmpty()
  @IsString()
  customerCategory: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  fixedMonthlyChargeEtb?: number;

  @IsOptional()
  @IsString()
  currency?: string;

  @IsNotEmpty()
  @IsString()
  effectiveFrom: string;

  @IsOptional()
  @IsString()
  effectiveTo?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsString()
  notes?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TariffBlockInputDto)
  blocks: TariffBlockInputDto[];
}

export class UpdateTariffDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() customerCategory?: string;
  @IsOptional() @IsNumber() @Min(0) fixedMonthlyChargeEtb?: number;
  @IsOptional() @IsString() effectiveFrom?: string;
  @IsOptional() @IsString() effectiveTo?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsBoolean() preserveHistory?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TariffBlockInputDto)
  blocks?: TariffBlockInputDto[];
}

export class RunMonthlyBillingDto {
  @IsOptional() @IsString() periodStart?: string;
  @IsOptional() @IsString() periodEnd?: string;
  @IsOptional() @IsInt() @Min(1) graceDays?: number;
  @IsOptional() @IsBoolean() allowEstimate?: boolean;
  @IsOptional() @IsNumber() @Min(0) fallbackEstimateLiters?: number;
}

export class GenerateCustomerBillDto {
  @IsNotEmpty() @IsString() customerId: string;
  @IsNotEmpty() @IsString() periodStart: string;
  @IsNotEmpty() @IsString() periodEnd: string;
  @IsOptional() @IsNumber() @Min(0) previousCumulativeLiters?: number;
  @IsOptional() @IsNumber() @Min(0) currentCumulativeLiters?: number;
  @IsOptional() @IsNumber() @Min(0) replacedMeterRolloverLiters?: number;
  @IsOptional() @IsBoolean() allowEstimate?: boolean;
  @IsOptional() @IsInt() @Min(1) graceDays?: number;
}

export class CreateBillAdjustmentDto {
  @IsIn(['credit', 'debit', 'reconciliation'])
  type: 'credit' | 'debit' | 'reconciliation';

  @IsNumber()
  @Min(0)
  amountEtb: number;

  @IsNotEmpty()
  @IsString()
  reason: string;

  @IsOptional() @IsNumber() @Min(0) actualCurrentReading?: number;
  @IsOptional() @IsNumber() @Min(0) actualUsageLiters?: number;
}

export class CreateBillDisputeDto {
  @IsNotEmpty()
  @IsString()
  reason: string;
}

export class ResolveBillDisputeDto {
  @IsIn(['under_review', 'resolved', 'rejected'])
  status: 'under_review' | 'resolved' | 'rejected';

  @IsOptional()
  @IsString()
  resolutionNotes?: string;

  @IsOptional()
  @IsIn(['credit', 'debit', 'reconciliation'])
  adjustmentType?: 'credit' | 'debit' | 'reconciliation';

  @IsOptional()
  @IsNumber()
  @Min(0)
  adjustmentAmountEtb?: number;
}
