import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class CreateDeviceDto {
  @IsNotEmpty() @IsString() meterId: string;
  @IsOptional() @IsString() customerId?: string;
  @IsOptional() @IsString() zone?: string;
  @IsOptional() @IsIn(['ONLINE', 'OFFLINE', 'WARNING']) connectivity?: 'ONLINE' | 'OFFLINE' | 'WARNING';
  @IsOptional() @IsIn(['OPEN', 'CLOSED']) valveState?: 'OPEN' | 'CLOSED';
  @IsOptional() @IsNumber() @Min(0) @Max(100) batteryPercent?: number;
  @IsOptional() @IsString() hardwareModel?: string;
  @IsOptional() @IsString() simNumber?: string;
  @IsOptional() @IsString() firmwareVersion?: string;
  @IsOptional() @IsBoolean() isSimulated?: boolean;
}

export class RecordLifecycleEventDto {
  @IsIn([
    'inventory',
    'assigned',
    'installed',
    'activated',
    'calibrated',
    'fault',
    'repaired',
    'replaced',
    'decommissioned',
  ])
  eventType:
    | 'inventory'
    | 'assigned'
    | 'installed'
    | 'activated'
    | 'calibrated'
    | 'fault'
    | 'repaired'
    | 'replaced'
    | 'decommissioned';

  @IsOptional() @IsString() ticketId?: string;
  @IsOptional() @IsString() technicianId?: string;
  @IsOptional() @IsNumber() @Min(0) finalReadingLiters?: number;
  @IsOptional() @IsString() newDeviceId?: string;
  @IsOptional() @IsString() newMeterId?: string;
  @IsOptional() @IsString() notes?: string;
  @IsOptional() @IsISO8601() occurredAt?: string;
}

export class ValveCommandDto {
  @IsOptional() @IsIn(['OPEN', 'CLOSED']) valveState?: 'OPEN' | 'CLOSED';
}

export class AckValveCommandDto {
  @IsIn(['acknowledged', 'failed'])
  status: 'acknowledged' | 'failed';

  @IsOptional()
  @IsIn(['OPEN', 'CLOSED'])
  actualValveState?: 'OPEN' | 'CLOSED';

  @IsOptional()
  @IsIn(['HARDWARE', 'SIMULATOR'])
  executionMode?: 'HARDWARE' | 'SIMULATOR';

  @IsOptional()
  @IsString()
  failureReason?: string;
}

export class RotateCredentialDto {
  @IsOptional()
  @IsBoolean()
  isSimulated?: boolean;
}

/** Payload an ESP32 meter or simulator posts to /api/devices/reading. */
export class ReadingDto {
  @IsNotEmpty() @IsString() meterId: string;
  @IsOptional() @IsString() deviceId?: string;
  @IsNumber() @Min(0) flowRateLpm: number;
  @IsNumber() @Min(0) totalUsageLiters: number;
  @IsNumber() @Min(0) turbidityNtu: number;
  @IsOptional() @IsNumber() @Min(0) @Max(14) ph?: number;
  @IsOptional() @IsNumber() @Min(0) conductivityUsCm?: number;
  @IsOptional() @IsNumber() @Min(0) residualChlorineMgL?: number;
  @IsOptional() @IsNumber() @Min(-10) @Max(100) temperatureC?: number;
  @IsIn(['OPEN', 'CLOSED']) valveState: 'OPEN' | 'CLOSED';
  @IsOptional() @IsIn(['ONLINE', 'OFFLINE', 'WARNING']) connectivity?: 'ONLINE' | 'OFFLINE' | 'WARNING';
  @IsNumber() @Min(0) @Max(100) batteryPercent: number;
  @IsOptional() @IsInt() @Min(0) sequenceNumber?: number;
  @IsOptional() @IsISO8601() deviceTimestamp?: string;
  @IsOptional() @IsBoolean() isSimulated?: boolean;
}
