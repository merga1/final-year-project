import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { getJwtSecret } from '../../config/env';
import { CustomersService } from '../../customers/customers.service';
import { TechniciansService } from '../../technicians/technicians.service';
import { AuthService } from '../auth.service';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    private readonly customers: CustomersService,
    private readonly technicians: TechniciansService,
    private readonly authService: AuthService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(),
    });
  }

  async validate(payload: any) {
    if (!payload?.sub) {
      throw new UnauthorizedException('Invalid authentication token');
    }

    const role = payload.role;
    if (!role) {
      throw new UnauthorizedException('Missing role claim');
    }

    if (payload.sid) {
      const active = await this.authService.isSessionActive(payload.sid, payload.sub);
      if (!active) {
        throw new UnauthorizedException('Session has been revoked or expired');
      }
    }

    if (role === 'technician') {
      const techId = payload.technicianId ?? payload.sub;
      const technician = await this.technicians.findOne(techId).catch(() => null);
      if (!technician || technician.accountStatus !== 'active') {
        throw new UnauthorizedException('Technician account is not active');
      }

      return {
        sub: technician.id,
        technicianId: technician.id,
        email: technician.email,
        name: technician.name,
        role: 'technician',
        mustChangePassword: technician.mustChangePassword ?? false,
        sid: payload.sid ?? null,
      };
    }

    const customer = await this.customers.findOne(payload.sub).catch(() => null);
    if (!customer || customer.accountStatus === 'suspended') {
      throw new UnauthorizedException('Account is suspended or unavailable');
    }

    const dbRole = customer.role || 'customer';
    if (role !== dbRole) {
      throw new UnauthorizedException('Account role mismatch');
    }

    return {
      sub: customer.id,
      email: customer.email,
      name: customer.name,
      role: dbRole,
      meterId: customer.meterId ?? null,
      sid: payload.sid ?? null,
    };
  }
}
