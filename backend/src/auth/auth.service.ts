import {
  Injectable,
  UnauthorizedException,
  ConflictException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Optional,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import * as crypto from 'crypto';
import { CustomersService } from '../customers/customers.service';
import { TechniciansService } from '../technicians/technicians.service';
import { DevicesService } from '../devices/devices.service';
import { SupportTicketsService } from '../support-tickets/support-tickets.service';
import { AuditService } from '../audit/audit.service';
import { EmailSenderService } from '../notifications/email-sender.service';
import { RefreshSession } from './refresh-session.entity';
import { PasswordResetToken } from './password-reset-token.entity';
import { RegisterMeterRequestDto } from './dto/auth.dto';
import {
  JWT_EXPIRES_IN_SECONDS,
  JWT_REFRESH_EXPIRES_IN_DAYS,
} from '../config/env';

const INVALID = 'Invalid credentials';
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export interface SessionClientMeta {
  userAgent?: string;
  ipAddress?: string;
}

function sha256(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getPasswordResetBaseUrl(): string {
  const configured =
    process.env.PASSWORD_RESET_URL_BASE?.trim() ||
    process.env.ADMIN_APP_URL?.trim() ||
    process.env.FRONTEND_URL?.trim() ||
    'http://localhost:3000';
  return configured.replace(/\/+$/, '');
}

function buildPasswordResetEmail(params: {
  name?: string | null;
  role: string;
  rawToken: string;
  ttlMinutes: number;
}) {
  const displayName = params.name?.trim() || 'there';
  const roleLabel =
    params.role === 'admin'
      ? 'Administrator'
      : params.role === 'technician'
        ? 'Technician'
        : 'Customer';
  const resetLink = `${getPasswordResetBaseUrl()}/reset-password?token=${encodeURIComponent(params.rawToken)}`;

  const text = [
    `Hello ${displayName},`,
    '',
    `We received a request to reset the password for your AquaSense ${roleLabel} account.`,
    '',
    `Reset your password in the browser using this link (valid for ${params.ttlMinutes} minutes):`,
    resetLink,
    '',
    `Or paste this reset token in the AquaSense mobile app or web reset screen:`,
    params.rawToken,
    '',
    'If you did not request a password reset, you can safely ignore this email.',
  ].join('\n');

  const safeName = escapeHtml(displayName);
  const safeRole = escapeHtml(roleLabel);
  const safeLink = escapeHtml(resetLink);
  const safeToken = escapeHtml(params.rawToken);

  const html = `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#f8fafc;color:#0f172a;">
  <div style="background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;padding:28px;">
    <div style="font-size:20px;font-weight:800;color:#1e6b52;margin-bottom:6px;">AquaSense Smart Water</div>
    <div style="font-size:12px;font-weight:700;letter-spacing:0.06em;color:#64748b;text-transform:uppercase;margin-bottom:20px;">Password Reset Request</div>
    <p style="margin:0 0 14px;font-size:15px;line-height:1.5;">Hello ${safeName},</p>
    <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
      We received a request to reset the password for your AquaSense <strong>${safeRole}</strong> account.
      This reset request expires in <strong>${params.ttlMinutes} minutes</strong> and can only be used once.
    </p>
    <p style="margin:0 0 20px;">
      <a href="${safeLink}" style="display:inline-block;background:#1e6b52;color:#ffffff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;">
        Reset Password
      </a>
    </p>
    <p style="margin:0 0 8px;font-size:13px;color:#475569;">
      Using the mobile app or resetting manually? Copy and paste this reset token:
    </p>
    <div style="background:#f1f5f9;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;font-family:monospace;font-size:12px;word-break:break-all;color:#0f172a;margin-bottom:18px;">
      ${safeToken}
    </div>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
      If the button above does not open, copy this link into your browser:<br />
      <a href="${safeLink}" style="color:#1e6b52;word-break:break-all;">${safeLink}</a>
    </p>
    <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
    <p style="margin:0;font-size:12px;color:#94a3b8;">
      If you did not request a password reset, you can safely ignore this email. Your existing password remains unchanged.
    </p>
  </div>
</div>`.trim();

  return {
    subject: 'AquaSense Password Reset Request',
    text,
    html,
  };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly customersService: CustomersService,
    private readonly techniciansService: TechniciansService,
    private readonly devicesService: DevicesService,
    private readonly supportTickets: SupportTicketsService,
    private readonly jwtService: JwtService,
    @InjectRepository(RefreshSession)
    private readonly refreshRepo: Repository<RefreshSession>,
    @InjectRepository(PasswordResetToken)
    private readonly resetRepo: Repository<PasswordResetToken>,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly emailSender?: EmailSenderService,
  ) {}

  private async issueSession(
    userPayload: Record<string, unknown>,
    meta?: SessionClientMeta,
  ) {
    const rawRefreshToken = crypto.randomBytes(48).toString('hex');
    const expiresAt = new Date(
      Date.now() + JWT_REFRESH_EXPIRES_IN_DAYS * 24 * 60 * 60 * 1000,
    );

    const session = await this.refreshRepo.save(
      this.refreshRepo.create({
        userId: String(userPayload.sub),
        role: String(userPayload.role || 'customer'),
        tokenHash: sha256(rawRefreshToken),
        userAgent: meta?.userAgent?.slice(0, 255) || null,
        ipAddress: meta?.ipAddress?.slice(0, 64) || null,
        expiresAt,
        revokedAt: null,
      }),
    );

    const accessToken = this.jwtService.sign({
      ...userPayload,
      sid: session.id,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: JWT_EXPIRES_IN_SECONDS,
      user: userPayload,
    };
  }

  private assertNotLocked(lockedUntil?: Date | null) {
    if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) {
      throw new HttpException(
        'Account temporarily locked due to repeated failed login attempts. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async recordFailedAttempt(
    kind: 'customer' | 'technician',
    id: string,
    currentFailures: number,
  ) {
    const nextCount = (currentFailures || 0) + 1;
    const lockedUntil =
      nextCount >= MAX_FAILED_LOGIN_ATTEMPTS
        ? new Date(Date.now() + LOCKOUT_DURATION_MS)
        : null;
    if (kind === 'customer') {
      await this.customersService.updateLockoutState(id, nextCount, lockedUntil);
    } else {
      await this.techniciansService.updateLockoutState(id, nextCount, lockedUntil);
    }
    await this.audit?.record({
      actor: `${kind}:${id}`,
      action: lockedUntil ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
      category: 'AUTH',
      targetEntity: id,
      details: lockedUntil
        ? `Account locked after ${nextCount} consecutive failed logins`
        : `Failed login attempt ${nextCount}/${MAX_FAILED_LOGIN_ATTEMPTS}`,
      status: lockedUntil ? 'WARNING' : 'FAILED',
    });
  }

  /** Customers/admins are looked up first, technicians second. The role comes only from the database. */
  async login(
    email: string,
    password: string,
    requestedRole?: 'customer' | 'technician',
    meta?: SessionClientMeta,
  ) {
    const customer = await this.customersService.findByEmailWithAuth(email);

    // When the technician portal is selected, resolve the technician account
    // first. Some people exist in both tables, and the portal choice must win.
    if (requestedRole !== 'technician' && customer) {
      this.assertNotLocked(customer.lockedUntil);
      const valid = Boolean(
        customer.passwordHash && (await bcrypt.compare(password, customer.passwordHash)),
      );
      if (!valid) {
        await this.recordFailedAttempt('customer', customer.id, customer.failedLoginAttempts);
        throw new UnauthorizedException(INVALID);
      }
      if (customer.accountStatus === 'suspended') {
        throw new UnauthorizedException('This account is suspended');
      }

      if (customer.failedLoginAttempts > 0 || customer.lockedUntil) {
        await this.customersService.updateLockoutState(customer.id, 0, null);
      }

      // Legacy pending accounts can sign in; clear the obsolete approval flag.
      if (customer.accountStatus === 'pending') {
        await this.customersService.update(customer.id, { accountStatus: 'active' });
        customer.accountStatus = 'active';
      }

      // Close obsolete registration-approval tickets from older backend builds.
      await this.supportTickets.closeLegacyRegistrationTickets(customer.id).catch(() => undefined);

      const role = customer.role || 'customer';

      await this.audit?.record({
        actor: `${customer.name} (${customer.email})`,
        action: 'USER_LOGIN',
        category: 'AUTH',
        targetEntity: customer.id,
        details: `Successful ${role} sign-in`,
        status: 'SUCCESS',
        ipAddress: meta?.ipAddress,
      });

      return this.issueSession(
        {
          sub: customer.id,
          email: customer.email,
          name: customer.name,
          role,
          meterId: customer.meterId ?? null,
        },
        meta,
      );
    }

    const technician = await this.techniciansService.findByEmailWithAuth(email);
    if (technician) {
      this.assertNotLocked(technician.lockedUntil);

      if (!technician.passwordHash) {
        throw new UnauthorizedException(
          'This technician account has no password yet. Ask an administrator to set one.',
        );
      }
      if (technician.accountStatus !== 'active') {
        throw new UnauthorizedException(
          'This technician account is not active. Contact an administrator.',
        );
      }
      if (!(await bcrypt.compare(password, technician.passwordHash))) {
        await this.recordFailedAttempt(
          'technician',
          technician.id,
          technician.failedLoginAttempts,
        );
        throw new UnauthorizedException(INVALID);
      }

      if (technician.failedLoginAttempts > 0 || technician.lockedUntil) {
        await this.techniciansService.updateLockoutState(technician.id, 0, null);
      }

      if (requestedRole && requestedRole !== 'technician') {
        throw new UnauthorizedException(
          'This is a technician account. Choose Technician on the previous screen.',
        );
      }

      await this.audit?.record({
        actor: `${technician.name} (${technician.email})`,
        action: 'USER_LOGIN',
        category: 'AUTH',
        targetEntity: technician.id,
        details: 'Successful technician sign-in',
        status: 'SUCCESS',
        ipAddress: meta?.ipAddress,
      });

      return this.issueSession(
        {
          sub: technician.id,
          technicianId: technician.id,
          email: technician.email,
          name: technician.name,
          role: 'technician',
          mustChangePassword: technician.mustChangePassword ?? false,
        },
        meta,
      );
    }

    if (requestedRole === 'technician' && customer) {
      throw new UnauthorizedException(
        'No technician account is registered with this email. Choose Customer on the previous screen.',
      );
    }

    throw new UnauthorizedException(INVALID);
  }

  async refresh(rawRefreshToken: string, meta?: SessionClientMeta) {
    if (!rawRefreshToken?.trim()) {
      throw new UnauthorizedException('Missing refresh token');
    }

    const session = await this.refreshRepo.findOneBy({
      tokenHash: sha256(rawRefreshToken.trim()),
    });
    if (!session) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    // Reuse detection: if an already-revoked refresh token is presented, revoke all user sessions.
    if (session.revokedAt) {
      await this.revokeAllSessions(session.userId, session.role);
      throw new UnauthorizedException('Refresh token has been revoked');
    }

    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      throw new UnauthorizedException('Refresh token expired');
    }

    let userPayload: Record<string, unknown>;
    if (session.role === 'technician') {
      const tech = await this.techniciansService.findOne(session.userId).catch(() => null);
      if (!tech || tech.accountStatus !== 'active') {
        await this.revokeAllSessions(session.userId, session.role);
        throw new UnauthorizedException('Technician account is not active');
      }
      userPayload = {
        sub: tech.id,
        technicianId: tech.id,
        email: tech.email,
        name: tech.name,
        role: 'technician',
        mustChangePassword: tech.mustChangePassword ?? false,
      };
    } else {
      const customer = await this.customersService.findOne(session.userId).catch(() => null);
      if (!customer || customer.accountStatus === 'suspended') {
        await this.revokeAllSessions(session.userId, session.role);
        throw new UnauthorizedException('Account is suspended or unavailable');
      }
      userPayload = {
        sub: customer.id,
        email: customer.email,
        name: customer.name,
        role: customer.role || session.role || 'customer',
        meterId: customer.meterId ?? null,
      };
    }

    await this.refreshRepo.update(session.id, { revokedAt: new Date() });
    return this.issueSession(userPayload, meta);
  }

  async logout(sid?: string, rawRefreshToken?: string) {
    const now = new Date();
    if (sid) {
      await this.refreshRepo.update({ id: sid, revokedAt: IsNull() }, { revokedAt: now });
    }
    if (rawRefreshToken?.trim()) {
      await this.refreshRepo.update(
        { tokenHash: sha256(rawRefreshToken.trim()), revokedAt: IsNull() },
        { revokedAt: now },
      );
    }
    return { success: true };
  }

  async revokeAllSessions(userId: string, role?: string) {
    const criteria: any = { userId, revokedAt: IsNull() };
    if (role) criteria.role = role;
    await this.refreshRepo.update(criteria, { revokedAt: new Date() });
    return { success: true };
  }

  async isSessionActive(sid: string, userId: string): Promise<boolean> {
    const session = await this.refreshRepo.findOneBy({ id: sid, userId });
    if (!session) return false;
    if (session.revokedAt) return false;
    return new Date(session.expiresAt).getTime() > Date.now();
  }

  async register(
    name: string,
    email: string,
    password: string,
    meterId?: string,
    address?: string,
    meta?: SessionClientMeta,
  ) {
    const normalizedEmail = email.trim().toLowerCase();
    if (
      (await this.customersService.findByEmail(normalizedEmail)) ||
      (await this.techniciansService.findByEmail(normalizedEmail))
    ) {
      throw new ConflictException('Email already registered');
    }

    const normalizedMeterId = meterId?.trim() || undefined;
    if (normalizedMeterId) {
      const device = await this.devicesService.findByMeterId(normalizedMeterId);
      if (!device) {
        throw new BadRequestException('Water meter number not found. Check the number or request a new meter.');
      }
      const linked = await this.customersService.findByMeterId(normalizedMeterId);
      if (device.customerId || linked) {
        throw new ConflictException('This water meter is already linked to an account');
      }
    }

    const customer = await this.customersService.create({
      name: name.trim(),
      email: normalizedEmail,
      passwordHash: await bcrypt.hash(password, 10),
      meterId: normalizedMeterId,
      address,
      role: 'customer',
      accountStatus: 'active',
    });

    if (normalizedMeterId) {
      await this.devicesService.updateByMeterId(normalizedMeterId, { customerId: customer.id });
    }

    return this.issueSession(
      {
        sub: customer.id,
        email: customer.email,
        name: customer.name,
        role: 'customer',
        meterId: customer.meterId ?? null,
      },
      meta,
    );
  }

  /**
   * Legacy signup endpoint kept for older app builds.
   * Creates an active account only — meter requests are created after login from Support.
   */
  async registerMeterRequest(dto: RegisterMeterRequestDto, meta?: SessionClientMeta) {
    return this.register(dto.name, dto.email, dto.password, undefined, dto.address.trim(), meta);
  }

  async changePassword(userId: string, role: string, oldPass: string, newPass: string) {
    const isTechnician = role === 'technician';
    const user = isTechnician
      ? await this.techniciansService.findOneWithAuth(userId)
      : await this.customersService.findOneWithAuth(userId);

    if (!user?.passwordHash) throw new UnauthorizedException('Account not found');
    if (!(await bcrypt.compare(oldPass, user.passwordHash))) {
      throw new UnauthorizedException('Incorrect current password');
    }

    const passwordHash = await bcrypt.hash(newPass, 10);
    if (isTechnician) {
      await this.techniciansService.updatePassword(userId, passwordHash);
    } else {
      await this.customersService.updatePasswordHash(userId, passwordHash);
    }

    // Revoke all refresh/access sessions so compromised sessions cannot persist after password change.
    await this.revokeAllSessions(userId);
    await this.audit?.record({
      actor: `${role}:${userId}`,
      action: 'PASSWORD_CHANGED',
      category: 'SECURITY',
      targetEntity: userId,
      details: `User updated password and revoked active sessions`,
      status: 'SUCCESS',
    });
    return { success: true, message: 'Password updated successfully' };
  }

  /**
   * Creates a single-use hashed reset token with 30-min expiry and sends reset
   * instructions by email without disclosing whether the email exists.
   */
  async forgotPassword(email: string) {
    const normalized = email?.trim().toLowerCase();
    if (normalized) {
      const customer = await this.customersService.findByEmailWithAuth(normalized);
      const technician = customer ? null : await this.techniciansService.findByEmailWithAuth(normalized);
      const account = customer ?? technician;
      const role = customer ? (customer.role || 'customer') : technician ? 'technician' : null;

      if (account && role && account.accountStatus !== 'suspended') {
        const now = new Date();
        // Ensure any earlier unused reset tokens for this account are superseded.
        await this.resetRepo.update(
          { userId: account.id, role, usedAt: IsNull() },
          { usedAt: now },
        );

        const rawToken = crypto.randomBytes(32).toString('hex');
        await this.resetRepo.save(
          this.resetRepo.create({
            userId: account.id,
            role,
            tokenHash: sha256(rawToken),
            expiresAt: new Date(now.getTime() + RESET_TOKEN_TTL_MS),
            usedAt: null,
          }),
        );

        const mail = buildPasswordResetEmail({
          name: account.name,
          role,
          rawToken,
          ttlMinutes: Math.round(RESET_TOKEN_TTL_MS / 60_000),
        });
        const sendResult = this.emailSender
          ? await this.emailSender.sendMail({
              to: account.email,
              subject: mail.subject,
              text: mail.text,
              html: mail.html,
            })
          : null;

        await this.audit?.record({
          actor: `${role}:${account.id}`,
          action: 'PASSWORD_RESET_REQUESTED',
          category: 'SECURITY',
          targetEntity: account.id,
          details: sendResult
            ? `Email dispatch (${sendResult.provider}): ${sendResult.ok ? 'sent' : sendResult.error || 'skipped'}`
            : 'Reset token issued (no email transport injected)',
          status: sendResult && !sendResult.ok && !sendResult.skipped ? 'FAILED' : 'SUCCESS',
        });
      }
    }

    return {
      success: true,
      message: 'If the account exists, reset instructions will be sent shortly.',
    };
  }

  async resetPassword(token: string, newPassword: string) {
    const record = await this.resetRepo.findOneBy({
      tokenHash: sha256(token.trim()),
    });

    if (
      !record ||
      record.usedAt ||
      new Date(record.expiresAt).getTime() <= Date.now()
    ) {
      throw new BadRequestException('Reset token is invalid or expired');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    if (record.role === 'technician') {
      await this.techniciansService.updatePassword(record.userId, passwordHash);
    } else {
      await this.customersService.updatePasswordHash(record.userId, passwordHash);
    }

    await this.resetRepo.update(record.id, { usedAt: new Date() });
    await this.revokeAllSessions(record.userId);
    await this.audit?.record({
      actor: `${record.role}:${record.userId}`,
      action: 'PASSWORD_RESET_COMPLETED',
      category: 'SECURITY',
      targetEntity: record.userId,
      details: 'Password reset via token and active sessions revoked',
      status: 'SUCCESS',
    });
    return { success: true, message: 'Password has been reset successfully' };
  }
}
