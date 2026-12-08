process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-suite-strong-jwt-secret-key-2026';
process.env.AUTH_RATE_LIMIT_MAX = '100';

import 'reflect-metadata';
import { describe, it, before, after, beforeEach } from 'node:test';
import * as assert from 'node:assert/strict';
import * as net from 'node:net';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';

import { configureApp } from '../src/app.config';
import { AuthController } from '../src/auth/auth.controller';
import { AuthService } from '../src/auth/auth.service';
import { JwtStrategy } from '../src/auth/strategies/jwt.strategy';
import { AuthRateLimitGuard } from '../src/auth/guards/rate-limit.guard';
import { RefreshSession } from '../src/auth/refresh-session.entity';
import { PasswordResetToken } from '../src/auth/password-reset-token.entity';
import { Customer } from '../src/customers/customer.entity';
import { CustomersService } from '../src/customers/customers.service';
import { Technician } from '../src/technicians/technician.entity';
import { TechniciansService } from '../src/technicians/technicians.service';
import { DevicesService } from '../src/devices/devices.service';
import { SupportTicketsService } from '../src/support-tickets/support-tickets.service';
import { SupportTicket } from '../src/support-tickets/support-ticket.entity';
import { EmailMessage, EmailSenderService } from '../src/notifications/email-sender.service';
import { getJwtSecret, JWT_EXPIRES_IN_SECONDS } from '../src/config/env';
import { InMemoryRepository } from './helpers/in-memory-repo';
import { invokeApp } from './helpers/http-invoke';

function extractResetToken(text: string): string | null {
  const linkMatch = text.match(/\/reset-password\?token=([a-f0-9]{64})/i);
  return linkMatch ? linkMatch[1] : null;
}

describe('Email Password Reset & SMTP Delivery Suite', () => {
  let app: INestApplication;
  let emailSender: EmailSenderService;
  let rateGuard: AuthRateLimitGuard;

  const customerRepo = new InMemoryRepository<Customer>({
    hiddenFields: ['passwordHash'],
    defaults: {
      role: 'customer',
      accountStatus: 'active',
      zone: 'Zone A',
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });
  const techRepo = new InMemoryRepository<Technician>({
    hiddenFields: ['passwordHash'],
    defaults: {
      accountStatus: 'active',
      status: 'on_duty',
      mustChangePassword: false,
      zone: 'Zone A',
      failedLoginAttempts: 0,
      lockedUntil: null,
    },
  });
  const refreshRepo = new InMemoryRepository<RefreshSession>();
  const resetRepo = new InMemoryRepository<PasswordResetToken>();
  const ticketRepo = new InMemoryRepository<SupportTicket>();

  let sentEmails: EmailMessage[] = [];
  let prevResetBaseUrl: string | undefined;

  before(async () => {
    prevResetBaseUrl = process.env.PASSWORD_RESET_URL_BASE;
    process.env.PASSWORD_RESET_URL_BASE = 'https://admin.aquasense.test';

    await customerRepo.save(
      customerRepo.create({
        name: 'Alice Admin',
        firstName: 'Alice',
        lastName: 'Admin',
        email: 'admin-reset@test.local',
        passwordHash: await bcrypt.hash('adminPass123', 10),
        role: 'admin',
        accountStatus: 'active',
        zone: 'HQ',
      }),
    );

    await customerRepo.save(
      customerRepo.create({
        name: 'Bob Customer',
        firstName: 'Bob',
        lastName: 'Customer',
        email: 'customer-reset@test.local',
        passwordHash: await bcrypt.hash('custPass123', 10),
        role: 'customer',
        accountStatus: 'active',
        zone: 'Bole',
      }),
    );

    await customerRepo.save(
      customerRepo.create({
        name: 'Suspended User',
        firstName: 'Suspended',
        lastName: 'User',
        email: 'suspended@test.local',
        passwordHash: await bcrypt.hash('suspPass123', 10),
        role: 'customer',
        accountStatus: 'suspended',
        zone: 'Bole',
      }),
    );

    await techRepo.save(
      techRepo.create({
        name: 'Tariq Tech',
        email: 'tech-reset@test.local',
        passwordHash: await bcrypt.hash('techPass123', 10),
        accountStatus: 'active',
        status: 'on_duty',
        zone: 'Bole',
      }),
    );

    const moduleRef = await Test.createTestingModule({
      imports: [
        PassportModule,
        JwtModule.register({
          secret: getJwtSecret(),
          signOptions: { expiresIn: JWT_EXPIRES_IN_SECONDS },
        }),
      ],
      controllers: [AuthController],
      providers: [
        AuthService,
        JwtStrategy,
        AuthRateLimitGuard,
        CustomersService,
        TechniciansService,
        EmailSenderService,
        { provide: getRepositoryToken(Customer), useValue: customerRepo },
        { provide: getRepositoryToken(Technician), useValue: techRepo },
        { provide: getRepositoryToken(RefreshSession), useValue: refreshRepo },
        { provide: getRepositoryToken(PasswordResetToken), useValue: resetRepo },
        { provide: getRepositoryToken(SupportTicket), useValue: ticketRepo },
        { provide: DevicesService, useValue: {} },
        {
          provide: SupportTicketsService,
          useValue: { closeLegacyRegistrationTickets: async () => undefined },
        },
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    emailSender = moduleRef.get(EmailSenderService);
    rateGuard = moduleRef.get(AuthRateLimitGuard);
  });

  beforeEach(() => {
    sentEmails = [];
    rateGuard.resetForTests();
    emailSender.setTransport(async (msg) => {
      sentEmails.push(msg);
      return {
        ok: true,
        provider: 'custom',
        providerRef: `mock_mail_${sentEmails.length}`,
      };
    });
  });

  after(async () => {
    if (prevResetBaseUrl === undefined) {
      delete process.env.PASSWORD_RESET_URL_BASE;
    } else {
      process.env.PASSWORD_RESET_URL_BASE = prevResetBaseUrl;
    }
    if (app) await app.close();
  });

  it('emails a reset link + token for customer/admin/technician accounts and rejects unknown or suspended emails silently', async () => {
    const unknown = await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'missing@test.local' },
    });
    const suspended = await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'suspended@test.local' },
    });
    assert.equal(unknown.status, 200);
    assert.equal(suspended.status, 200);
    assert.equal(sentEmails.length, 0);

    // Customer flow
    const reqCust = await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'CUSTOMER-RESET@test.local' },
    });
    assert.equal(reqCust.status, 200);
    assert.deepEqual(reqCust.json, unknown.json);
    assert.equal(reqCust.json.token, undefined);
    assert.equal(sentEmails.length, 1);

    const custMail = sentEmails[0];
    assert.equal(custMail.to, 'customer-reset@test.local');
    assert.match(custMail.subject, /AquaSense Password Reset/i);
    assert.ok(custMail.text.includes('https://admin.aquasense.test/reset-password?token='));
    assert.ok(custMail.html?.includes('https://admin.aquasense.test/reset-password?token='));

    const custToken = extractResetToken(custMail.text);
    assert.ok(custToken && custToken.length === 64);

    const resetCust = await invokeApp(app, '/auth/reset-password', {
      method: 'POST',
      body: { token: custToken, newPassword: 'newCustomerPass99' },
    });
    assert.equal(resetCust.status, 200);

    const oldLogin = await invokeApp(app, '/auth/login', {
      method: 'POST',
      body: { email: 'customer-reset@test.local', password: 'custPass123' },
    });
    assert.equal(oldLogin.status, 401);

    const newLogin = await invokeApp(app, '/auth/login', {
      method: 'POST',
      body: { email: 'customer-reset@test.local', password: 'newCustomerPass99' },
    });
    assert.equal(newLogin.status, 200);

    // Technician flow
    const reqTech = await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'tech-reset@test.local' },
    });
    assert.equal(reqTech.status, 200);
    assert.equal(sentEmails.length, 2);

    const techToken = extractResetToken(sentEmails[1].text);
    assert.ok(techToken);

    const resetTech = await invokeApp(app, '/auth/reset-password', {
      method: 'POST',
      body: { token: techToken, newPassword: 'newTechPass99' },
    });
    assert.equal(resetTech.status, 200);

    const techLogin = await invokeApp(app, '/auth/login', {
      method: 'POST',
      body: {
        email: 'tech-reset@test.local',
        password: 'newTechPass99',
        role: 'technician',
      },
    });
    assert.equal(techLogin.status, 200);
  });

  it('invalidates superseded reset tokens when a newer reset email is requested', async () => {
    await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'admin-reset@test.local' },
    });
    await invokeApp(app, '/auth/forgot-password', {
      method: 'POST',
      body: { email: 'admin-reset@test.local' },
    });

    assert.equal(sentEmails.length, 2);
    const olderToken = extractResetToken(sentEmails[0].text)!;
    const latestToken = extractResetToken(sentEmails[1].text)!;
    assert.notEqual(olderToken, latestToken);

    const olderRes = await invokeApp(app, '/auth/reset-password', {
      method: 'POST',
      body: { token: olderToken, newPassword: 'adminUpdatedPass1' },
    });
    assert.equal(olderRes.status, 400);

    const latestRes = await invokeApp(app, '/auth/reset-password', {
      method: 'POST',
      body: { token: latestToken, newPassword: 'adminUpdatedPass2' },
    });
    assert.equal(latestRes.status, 200);

    const loginRes = await invokeApp(app, '/auth/login', {
      method: 'POST',
      body: { email: 'admin-reset@test.local', password: 'adminUpdatedPass2' },
    });
    assert.equal(loginRes.status, 200);
  });

  it('delivers multipart MIME reset email over SMTP AUTH PLAIN wire protocol', async () => {
    const receivedCommands: string[] = [];
    let receivedDataBody = '';

    const smtpServer = net.createServer((socket) => {
      let inData = false;
      let buf = '';
      socket.write('220 localhost ESMTP MockServer\r\n');

      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        if (inData) {
          const endMarker = buf.indexOf('\r\n.\r\n');
          if (endMarker !== -1) {
            receivedDataBody = buf.slice(0, endMarker);
            buf = buf.slice(endMarker + 5);
            inData = false;
            socket.write('250 2.0.0 Ok: queued as smtp-mock-1\r\n');
          }
          return;
        }

        while (buf.includes('\r\n')) {
          const idx = buf.indexOf('\r\n');
          const line = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          receivedCommands.push(line);

          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO')) {
            socket.write('250-localhost\r\n250 AUTH PLAIN LOGIN\r\n');
          } else if (upper.startsWith('AUTH PLAIN')) {
            socket.write('235 2.7.0 Authentication successful\r\n');
          } else if (upper.startsWith('MAIL FROM:')) {
            socket.write('250 2.1.0 Ok\r\n');
          } else if (upper.startsWith('RCPT TO:')) {
            socket.write('250 2.1.5 Ok\r\n');
          } else if (upper === 'DATA') {
            inData = true;
            socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
            break;
          } else if (upper === 'QUIT') {
            socket.write('221 2.0.0 Bye\r\n');
            socket.end();
          } else {
            socket.write('250 Ok\r\n');
          }
        }
      });
    });

    await new Promise<void>((resolve) => smtpServer.listen(0, '127.0.0.1', resolve));
    const addr = smtpServer.address() as net.AddressInfo;

    const savedEnv = {
      SMTP_HOST: process.env.SMTP_HOST,
      SMTP_PORT: process.env.SMTP_PORT,
      SMTP_SECURE: process.env.SMTP_SECURE,
      SMTP_USER: process.env.SMTP_USER,
      SMTP_PASS: process.env.SMTP_PASS,
      EMAIL_FROM: process.env.EMAIL_FROM,
    };

    try {
      emailSender.setTransport(null);
      process.env.SMTP_HOST = '127.0.0.1';
      process.env.SMTP_PORT = String(addr.port);
      process.env.SMTP_SECURE = 'false';
      process.env.SMTP_USER = 'mailer@aquasense.test';
      process.env.SMTP_PASS = 'secret-smtp-pass';
      process.env.EMAIL_FROM = 'AquaSense <no-reply@aquasense.test>';

      const res = await invokeApp(app, '/auth/forgot-password', {
        method: 'POST',
        body: { email: 'customer-reset@test.local' },
      });
      assert.equal(res.status, 200);

      assert.ok(receivedCommands.some((c) => c.startsWith('AUTH PLAIN ')));
      assert.ok(receivedCommands.includes('MAIL FROM:<no-reply@aquasense.test>'));
      assert.ok(receivedCommands.includes('RCPT TO:<customer-reset@test.local>'));
      assert.match(receivedDataBody, /Subject: AquaSense Password Reset Request/);
      assert.match(receivedDataBody, /https:\/\/admin\.aquasense\.test\/reset-password\?token=/);
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = val;
        }
      }
      await new Promise<void>((resolve) => smtpServer.close(() => resolve()));
    }
  });
});
