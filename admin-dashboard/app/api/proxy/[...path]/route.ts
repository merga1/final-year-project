import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  TOKEN_COOKIE,
  REFRESH_COOKIE,
  USER_COOKIE,
  getBackendBaseUrl,
  getCookieOptions,
} from '../../../../lib/auth';

const ALLOWED_AUTH_PATHS = new Set(['auth/change-password', 'auth/logout-all']);

function isAllowedProxyPath(segments: string[]): boolean {
  if (!segments.length) return false;
  if (segments.some((s) => s === '..' || s.includes('://'))) return false;
  const joined = segments.join('/');
  return joined.startsWith('api/') || ALLOWED_AUTH_PATHS.has(joined);
}

async function tryRefreshSession(apiBase: string, refreshToken: string) {
  const res = await fetch(`${apiBase}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.accessToken || data?.user?.role !== 'admin') return null;
  return data as {
    accessToken: string;
    refreshToken?: string;
    expiresIn?: number;
    user: { sub?: string; name: string; email: string; role: string };
  };
}

async function handleProxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> },
) {
  const { path } = await context.params;
  if (!isAllowedProxyPath(path)) {
    return NextResponse.json({ message: 'Forbidden proxy path' }, { status: 403 });
  }

  const cookieStore = await cookies();
  let token = cookieStore.get(TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;
  const apiBase = getBackendBaseUrl();

  let refreshedSession: Awaited<ReturnType<typeof tryRefreshSession>> = null;
  if (!token && refreshToken) {
    refreshedSession = await tryRefreshSession(apiBase, refreshToken);
    if (refreshedSession) {
      token = refreshedSession.accessToken;
    }
  }

  if (!token) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  const targetUrl = `${apiBase}/${path.join('/')}${req.nextUrl.search}`;
  const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
  const rawBody = hasBody ? await req.text() : undefined;

  const forward = (bearer: string) =>
    fetch(targetUrl, {
      method: req.method,
      headers: {
        Authorization: `Bearer ${bearer}`,
        ...(hasBody ? { 'Content-Type': req.headers.get('content-type') || 'application/json' } : {}),
      },
      ...(hasBody ? { body: rawBody } : {}),
      cache: 'no-store',
    });

  let backendRes = await forward(token);

  if (backendRes.status === 401 && refreshToken && !refreshedSession) {
    refreshedSession = await tryRefreshSession(apiBase, refreshToken);
    if (refreshedSession) {
      token = refreshedSession.accessToken;
      backendRes = await forward(token);
    }
  }

  const responseText = await backendRes.text();
  const nextRes = new NextResponse(responseText, {
    status: backendRes.status,
    headers: {
      'Content-Type': backendRes.headers.get('content-type') || 'application/json',
    },
  });

  if (backendRes.status === 401 && !refreshedSession) {
    nextRes.cookies.delete(TOKEN_COOKIE);
    nextRes.cookies.delete(REFRESH_COOKIE);
    nextRes.cookies.delete(USER_COOKIE);
    return nextRes;
  }

  if (refreshedSession) {
    const accessMaxAge = Number(refreshedSession.expiresIn) || 3600;
    const refreshMaxAge = 30 * 24 * 3600;
    nextRes.cookies.set({
      name: TOKEN_COOKIE,
      value: refreshedSession.accessToken,
      ...getCookieOptions(true, accessMaxAge),
    });
    if (refreshedSession.refreshToken) {
      nextRes.cookies.set({
        name: REFRESH_COOKIE,
        value: refreshedSession.refreshToken,
        ...getCookieOptions(true, refreshMaxAge),
      });
    }
  }

  return nextRes;
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PATCH = handleProxy;
export const PUT = handleProxy;
export const DELETE = handleProxy;
