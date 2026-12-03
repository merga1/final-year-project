import { cookies } from 'next/headers';

export const TOKEN_COOKIE = 'sw_token';
export const REFRESH_COOKIE = 'sw_refresh_token';
export const USER_COOKIE = 'sw_user';

export function getBackendBaseUrl(): string {
  return (
    process.env.API_BASE_URL ??
    process.env.NEXT_PUBLIC_API_URL ??
    'https://backend-five-liart-75.vercel.app'
  )
    .replace(/^\uFEFF/, '')
    .trim();
}

export function getCookieOptions(httpOnly: boolean, maxAgeSeconds: number) {
  return {
    httpOnly,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

/** Read JWT from server-side cookie store (Server Components & Route Handlers only). */
export async function getServerToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(TOKEN_COOKIE)?.value ?? null;
}

/** Read refresh token from server-side HttpOnly cookie store. */
export async function getServerRefreshToken(): Promise<string | null> {
  const jar = await cookies();
  return jar.get(REFRESH_COOKIE)?.value ?? null;
}

/** Read parsed non-secret user display metadata from cookie store (Server Components only). */
export async function getServerUser(): Promise<{ sub?: string; name: string; email: string; role: string } | null> {
  const jar = await cookies();
  const raw = jar.get(USER_COOKIE)?.value;
  if (!raw) return null;
  try {
    return JSON.parse(decodeURIComponent(raw));
  } catch {
    return null;
  }
}
