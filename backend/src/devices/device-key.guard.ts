import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { DevicesService } from './devices.service';

/**
 * Authenticates IoT device requests (`POST /api/devices/reading`, command polling & acks)
 * via per-device credentials (`device_credentials`), falling back to `DEVICE_API_KEY`
 * only for meters that have not yet been provisioned with an individual key.
 */
@Injectable()
export class DeviceKeyGuard implements CanActivate {
  constructor(private readonly devicesService: DevicesService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const rawHeader = req.headers?.['x-device-key'];
    const authHeader = req.headers?.['authorization'];

    let providedKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    if (!providedKey && typeof authHeader === 'string' && authHeader.startsWith('Device ')) {
      providedKey = authHeader.slice('Device '.length).trim();
    }

    const meterId = req.params?.meterId ?? req.body?.meterId;
    if (!meterId || typeof meterId !== 'string') {
      throw new UnauthorizedException('Missing meterId for device authentication');
    }

    const authResult = await this.devicesService.authenticateDeviceRequest(
      meterId.trim(),
      typeof providedKey === 'string' ? providedKey.trim() : undefined,
    );

    req.deviceAuth = authResult;
    return true;
  }
}
