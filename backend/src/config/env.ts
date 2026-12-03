/** Central place for reading environment variables safely without hardcoded secrets. */

const clean = (value?: string) => value?.replace(/^\uFEFF/, '').trim() || undefined;

const INSECURE_SECRET_PLACEHOLDERS = new Set([
  'change-me-in-production',
  'dev-only-insecure-secret',
  'secret',
  'jwt_secret',
]);

export const isProduction = () => process.env.NODE_ENV === 'production';
export const isServerless = () =>
  Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

/** Cross-driver timestamp column type (`timestamp` for Postgres, `datetime` for SQLite). */
export const getTimestampColumnType = (): 'timestamp' | 'datetime' =>
  clean(process.env.DATABASE_URL) || clean(process.env.POSTGRES_URL) ? 'timestamp' : 'datetime';

/** PostgreSQL connection string, or undefined when local SQLite should be used. */
export function getDatabaseUrl(): string | undefined {
  const url = clean(process.env.DATABASE_URL) ?? clean(process.env.POSTGRES_URL);
  if (!url && isServerless()) {
    throw new Error('DATABASE_URL (or POSTGRES_URL) must be configured in serverless deployments.');
  }
  return url;
}

/**
 * JWT signing secret. Missing or placeholder secrets fail fast in production/serverless;
 * local development uses an explicit dev-only ephemeral fallback.
 */
export function getJwtSecret(): string {
  const secret = clean(process.env.JWT_SECRET);
  if (secret && !INSECURE_SECRET_PLACEHOLDERS.has(secret)) {
    return secret;
  }
  if (isProduction() || isServerless()) {
    throw new Error(
      'JWT_SECRET environment variable must be set to a strong non-default secret in production.',
    );
  }
  return secret || 'dev-only-insecure-secret-local';
}

/** Secret used to sign/verify refresh tokens (falls back to derived key only in non-prod or explicit JWT_REFRESH_SECRET). */
export function getJwtRefreshSecret(): string {
  const secret = clean(process.env.JWT_REFRESH_SECRET);
  if (secret && !INSECURE_SECRET_PLACEHOLDERS.has(secret)) {
    return secret;
  }
  if (isProduction() || isServerless()) {
    const jwtSecret = getJwtSecret();
    return `${jwtSecret}:refresh-scope`;
  }
  return 'dev-only-insecure-refresh-secret-local';
}

/** Access token lifetime in seconds (default 1 hour; override via JWT_EXPIRES_IN_SECONDS). */
export const JWT_EXPIRES_IN_SECONDS = Number(process.env.JWT_EXPIRES_IN_SECONDS) || 3600;

/** Refresh session lifetime in days (default 30 days). */
export const JWT_REFRESH_EXPIRES_IN_DAYS = Number(process.env.JWT_REFRESH_EXPIRES_IN_DAYS) || 30;

/** Allowed browser origins. Unset = allow all (development only). */
export function getCorsOrigins(): string[] | true {
  const list = clean(process.env.CORS_ORIGINS);
  if (list) {
    return list
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
  }
  return true;
}

/** Shared secret that IoT meters send in the `x-device-key` header. */
export const getDeviceApiKey = () => clean(process.env.DEVICE_API_KEY);
