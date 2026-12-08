import { Injectable, Logger } from '@nestjs/common';
import * as crypto from 'crypto';
import * as net from 'net';
import * as tls from 'tls';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  from?: string;
}

export interface EmailSendResult {
  ok: boolean;
  provider: 'custom' | 'smtp' | 'resend' | 'webhook' | 'unconfigured';
  providerRef?: string;
  skipped?: boolean;
  error?: string;
}

export type EmailTransport = (msg: EmailMessage) => Promise<EmailSendResult>;

function extractAddress(mailbox: string): string {
  const match = mailbox.match(/<([^>]+)>/);
  return (match ? match[1] : mailbox).replace(/[\r\n<>]/g, '').trim();
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function encodeSmtpBody(text: string): string {
  return text
    .replace(/\r?\n/g, '\r\n')
    .split('\r\n')
    .map((line) => (line.startsWith('.') ? `.${line}` : line))
    .join('\r\n');
}

export function buildMimeMessage(msg: EmailMessage, from: string): string {
  const messageId = `<${crypto.randomUUID()}@aquasense.local>`;
  const dateHeader = new Date().toUTCString();
  const safeFrom = sanitizeHeaderValue(from);
  const safeTo = sanitizeHeaderValue(msg.to);
  const safeSubject = sanitizeHeaderValue(msg.subject);

  if (!msg.html) {
    const headers = [
      `From: ${safeFrom}`,
      `To: ${safeTo}`,
      `Subject: ${safeSubject}`,
      `Date: ${dateHeader}`,
      `Message-ID: ${messageId}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
    ].join('\r\n');
    return `${headers}\r\n\r\n${encodeSmtpBody(msg.text)}\r\n.`;
  }

  const boundary = `=_AquaSense_${crypto.randomBytes(12).toString('hex')}`;
  const headers = [
    `From: ${safeFrom}`,
    `To: ${safeTo}`,
    `Subject: ${safeSubject}`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ].join('\r\n');

  const body = [
    `--${boundary}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    msg.text,
    `--${boundary}`,
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: 8bit',
    '',
    msg.html,
    `--${boundary}--`,
  ].join('\r\n');

  return `${headers}\r\n\r\n${encodeSmtpBody(body)}\r\n.`;
}

interface SmtpResponse {
  code: number;
  lines: string[];
  raw: string;
}

class SmtpClientSession {
  private buffer = '';
  private socket: net.Socket | tls.TLSSocket;
  private waitQueue: Array<{
    resolve: (res: SmtpResponse) => void;
    reject: (err: Error) => void;
  }> = [];
  private closed = false;

  constructor(socket: net.Socket | tls.TLSSocket, timeoutMs: number) {
    this.socket = socket;
    this.attachSocket(socket, timeoutMs);
  }

  private attachSocket(socket: net.Socket | tls.TLSSocket, timeoutMs: number) {
    socket.setEncoding('utf8');
    socket.setTimeout(timeoutMs);

    const onData = (chunk: string) => {
      this.buffer += chunk;
      this.flushResponses();
    };
    const onError = (err: Error) => {
      this.failPending(err);
    };
    const onTimeout = () => {
      const err = new Error('SMTP connection timed out');
      socket.destroy(err);
      this.failPending(err);
    };
    const onClose = () => {
      this.closed = true;
      this.failPending(new Error('SMTP connection closed unexpectedly'));
    };

    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('timeout', onTimeout);
    socket.on('close', onClose);
  }

  private failPending(err: Error) {
    while (this.waitQueue.length > 0) {
      const pending = this.waitQueue.shift()!;
      pending.reject(err);
    }
  }

  private flushResponses() {
    while (this.waitQueue.length > 0) {
      let cursor = 0;
      let code = 0;
      let foundEnd = false;
      const collected: string[] = [];

      while (true) {
        const nl = this.buffer.indexOf('\n', cursor);
        if (nl === -1) break;
        const rawLine = this.buffer.slice(cursor, nl).replace(/\r$/, '');
        cursor = nl + 1;
        collected.push(rawLine);

        const match = rawLine.match(/^(\d{3})([ -])(.*)$/);
        if (match && match[2] === ' ') {
          code = Number(match[1]);
          foundEnd = true;
          break;
        }
      }

      if (!foundEnd) return;

      this.buffer = this.buffer.slice(cursor);
      const pending = this.waitQueue.shift()!;
      pending.resolve({
        code,
        lines: collected,
        raw: collected.join('\n'),
      });
    }
  }

  readResponse(): Promise<SmtpResponse> {
    if (this.closed) {
      return Promise.reject(new Error('SMTP connection is closed'));
    }
    return new Promise((resolve, reject) => {
      this.waitQueue.push({ resolve, reject });
      this.flushResponses();
    });
  }

  async command(line: string, expectedCodes: number[]): Promise<SmtpResponse> {
    const respPromise = this.readResponse();
    this.socket.write(`${line}\r\n`);
    const resp = await respPromise;
    if (!expectedCodes.includes(resp.code)) {
      throw new Error(`SMTP error (${resp.code}): ${resp.raw}`);
    }
    return resp;
  }

  upgradeToTls(host: string, rejectUnauthorized: boolean, timeoutMs: number): Promise<void> {
    const rawSocket = this.socket;
    rawSocket.removeAllListeners('data');
    rawSocket.removeAllListeners('error');
    rawSocket.removeAllListeners('timeout');
    rawSocket.removeAllListeners('close');

    return new Promise((resolve, reject) => {
      const tlsSocket = tls.connect(
        {
          socket: rawSocket,
          servername: host,
          rejectUnauthorized,
        },
        () => {
          this.socket = tlsSocket;
          this.buffer = '';
          this.attachSocket(tlsSocket, timeoutMs);
          resolve();
        },
      );
      tlsSocket.once('error', reject);
    });
  }

  close() {
    this.closed = true;
    try {
      this.socket.end();
      this.socket.destroy();
    } catch {
      // Ignore socket shutdown errors.
    }
  }
}

@Injectable()
export class EmailSenderService {
  private readonly logger = new Logger(EmailSenderService.name);
  private customTransport: EmailTransport | null = null;

  /** Allows tests or custom mail backends to intercept outgoing emails cleanly. */
  setTransport(transport: EmailTransport | null) {
    this.customTransport = transport;
  }

  getDefaultFromAddress(): string {
    return (
      process.env.EMAIL_FROM?.trim() ||
      process.env.SMTP_FROM?.trim() ||
      process.env.SMTP_USER?.trim() ||
      'AquaSense Water <no-reply@aquasense.local>'
    );
  }

  async sendMail(message: EmailMessage): Promise<EmailSendResult> {
    const from = message.from?.trim() || this.getDefaultFromAddress();
    const payload: EmailMessage = { ...message, from };

    if (this.customTransport) {
      return this.customTransport(payload);
    }

    const smtpHost = process.env.SMTP_HOST?.trim();
    if (smtpHost) {
      return this.sendViaSmtp(payload, smtpHost);
    }

    const resendKey = process.env.RESEND_API_KEY?.trim();
    if (resendKey) {
      return this.sendViaResend(payload, resendKey);
    }

    const webhookUrl = process.env.EMAIL_WEBHOOK_URL?.trim();
    if (webhookUrl) {
      return this.sendViaWebhook(payload, webhookUrl);
    }

    this.logger.warn(
      `Email delivery not configured (set SMTP_HOST, RESEND_API_KEY, or EMAIL_WEBHOOK_URL). Skipped sending "${payload.subject}" to ${payload.to}.`,
    );
    return {
      ok: false,
      provider: 'unconfigured',
      skipped: true,
      error: 'Email transport is not configured',
    };
  }

  private async sendViaResend(
    message: EmailMessage,
    apiKey: string,
  ): Promise<EmailSendResult> {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          from: message.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
        }),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        return {
          ok: false,
          provider: 'resend',
          error: `Resend HTTP ${res.status}${errBody ? `: ${errBody}` : ''}`,
        };
      }
      const data: any = await res.json().catch(() => ({}));
      return {
        ok: true,
        provider: 'resend',
        providerRef: data?.id ?? `resend_${Date.now()}`,
      };
    } catch (err: any) {
      return {
        ok: false,
        provider: 'resend',
        error: err?.message ?? 'Resend request failed',
      };
    }
  }

  private async sendViaWebhook(
    message: EmailMessage,
    webhookUrl: string,
  ): Promise<EmailSendResult> {
    const apiKey = process.env.EMAIL_API_KEY?.trim();
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(message),
      });
      if (!res.ok) {
        return {
          ok: false,
          provider: 'webhook',
          error: `Email webhook HTTP ${res.status}`,
        };
      }
      const data: any = await res.json().catch(() => ({}));
      return {
        ok: true,
        provider: 'webhook',
        providerRef: data?.id ?? data?.messageId ?? `webhook_${Date.now()}`,
      };
    } catch (err: any) {
      return {
        ok: false,
        provider: 'webhook',
        error: err?.message ?? 'Email webhook request failed',
      };
    }
  }

  private async sendViaSmtp(
    message: EmailMessage,
    host: string,
  ): Promise<EmailSendResult> {
    const port = Number(process.env.SMTP_PORT || 587);
    const secureEnv = process.env.SMTP_SECURE?.trim().toLowerCase();
    const implicitTls = secureEnv === 'true' || (secureEnv !== 'false' && port === 465);
    const rejectUnauthorized =
      process.env.SMTP_TLS_REJECT_UNAUTHORIZED?.trim().toLowerCase() !== 'false';
    const timeoutMs = Number(process.env.SMTP_TIMEOUT_MS || 15000);
    const heloDomain =
      process.env.SMTP_HELO_DOMAIN?.trim() || 'aquasense.local';
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASS ?? '';

    const rawSocket = await new Promise<net.Socket | tls.TLSSocket>(
      (resolve, reject) => {
        const onConnectError = (err: Error) => reject(err);
        if (implicitTls) {
          const sock = tls.connect(
            { host, port, servername: host, rejectUnauthorized },
            () => {
              sock.off('error', onConnectError);
              resolve(sock);
            },
          );
          sock.once('error', onConnectError);
        } else {
          const sock = net.connect({ host, port }, () => {
            sock.off('error', onConnectError);
            resolve(sock);
          });
          sock.once('error', onConnectError);
        }
      },
    ).catch((err: Error) => {
      return err;
    });

    if (rawSocket instanceof Error) {
      return {
        ok: false,
        provider: 'smtp',
        error: rawSocket.message,
      };
    }

    const session = new SmtpClientSession(rawSocket, timeoutMs);
    try {
      const greeting = await session.readResponse();
      if (greeting.code !== 220) {
        throw new Error(`Unexpected SMTP greeting (${greeting.code}): ${greeting.raw}`);
      }

      let ehlo = await session.command(`EHLO ${heloDomain}`, [250]);
      const supportsStartTls = ehlo.lines.some((line) =>
        /\bSTARTTLS\b/i.test(line),
      );

      if (
        !implicitTls &&
        (supportsStartTls ||
          process.env.SMTP_STARTTLS?.trim().toLowerCase() === 'true')
      ) {
        await session.command('STARTTLS', [220]);
        await session.upgradeToTls(host, rejectUnauthorized, timeoutMs);
        ehlo = await session.command(`EHLO ${heloDomain}`, [250]);
      }

      if (user) {
        const authLine = ehlo.lines.find((line) => /\bAUTH\b/i.test(line)) ?? '';
        if (/\bPLAIN\b/i.test(authLine)) {
          const token = Buffer.from(`\u0000${user}\u0000${pass}`, 'utf8').toString(
            'base64',
          );
          await session.command(`AUTH PLAIN ${token}`, [235]);
        } else {
          await session.command('AUTH LOGIN', [334]);
          await session.command(
            Buffer.from(user, 'utf8').toString('base64'),
            [334],
          );
          await session.command(
            Buffer.from(pass, 'utf8').toString('base64'),
            [235],
          );
        }
      }

      const envelopeFrom = extractAddress(message.from || this.getDefaultFromAddress());
      const envelopeTo = extractAddress(message.to);
      await session.command(`MAIL FROM:<${envelopeFrom}>`, [250]);
      await session.command(`RCPT TO:<${envelopeTo}>`, [250, 251]);
      await session.command('DATA', [354]);
      const dataResp = await session.command(
        buildMimeMessage(message, message.from || this.getDefaultFromAddress()),
        [250],
      );

      try {
        await session.command('QUIT', [221, 250]);
      } catch {
        // Mail was already accepted (250). Ignore QUIT teardown glitches.
      }

      return {
        ok: true,
        provider: 'smtp',
        providerRef: dataResp.raw || `smtp_${Date.now()}`,
      };
    } catch (err: any) {
      return {
        ok: false,
        provider: 'smtp',
        error: err?.message ?? 'SMTP delivery failed',
      };
    } finally {
      session.close();
    }
  }
}
