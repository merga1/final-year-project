import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

interface WindowEntry {
  count: number;
  resetAt: number;
}

/**
 * Lightweight in-memory sliding-window rate limiter for auth endpoints.
 * Keys requests by client IP + path so brute-force login/reset attempts return HTTP 429.
 */
@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  private readonly store = new Map<string, WindowEntry>();
  private readonly windowMs = Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS) || 60_000;
  private readonly maxRequests = Number(process.env.AUTH_RATE_LIMIT_MAX) || 20;

  canActivate(context: ExecutionContext): boolean {
    if (process.env.AUTH_RATE_LIMIT_DISABLED === 'true') {
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const forwarded = req.headers?.['x-forwarded-for'];
    const clientIp =
      (Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim()) ||
      req.ip ||
      'unknown';
    const routePath = req.route?.path || req.url || 'auth';
    const key = `${clientIp}:${routePath}`;

    const now = Date.now();
    const existing = this.store.get(key);

    if (!existing || existing.resetAt <= now) {
      this.store.set(key, { count: 1, resetAt: now + this.windowMs });
      // Prune stale entries opportunistically so memory remains bounded.
      if (this.store.size > 5000) {
        for (const [entryKey, val] of this.store.entries()) {
          if (val.resetAt <= now) this.store.delete(entryKey);
        }
      }
      return true;
    }

    existing.count += 1;
    if (existing.count > this.maxRequests) {
      throw new HttpException(
        'Too many authentication requests. Please try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  resetForTests() {
    this.store.clear();
  }
}
