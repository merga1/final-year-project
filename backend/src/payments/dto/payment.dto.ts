import { IsIn, IsNumber, IsOptional, IsPositive, IsString } from 'class-validator';

export class CreatePaymentDto {
  @IsOptional() @IsString() billId?: string;
  /** Ignored when `billId` is given: the bill's own server-side amount is used. */
  @IsOptional() @IsNumber() @IsPositive() amount?: number;
  @IsOptional()
  @IsIn(['chapa', 'telebirr', 'cbe_birr', 'bank_transfer', 'mobile_payment', 'cash'])
  method?: 'chapa' | 'telebirr' | 'cbe_birr' | 'bank_transfer' | 'mobile_payment' | 'cash';
  @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsString() idempotencyKey?: string;
}

export class CreateChapaPaymentDto {
  @IsOptional() @IsString() billId?: string;
  @IsOptional() @IsNumber() @IsPositive() amount?: number;
  @IsOptional() @IsString() reference?: string;
  @IsOptional() @IsString() idempotencyKey?: string;
  @IsOptional() @IsString() returnUrl?: string;
}

export class RefundPaymentDto {
  @IsOptional() @IsString() reason?: string;
}
