import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  TOKEN_COOKIE,
  REFRESH_COOKIE,
  USER_COOKIE,
  getBackendBaseUrl,
  getCookieOptions,
} from '../../../../lib/auth';

export async function POST(request: Request) {
  try {
    const { email, password } = await request.json();
    const apiBase = getBackendBaseUrl();

    const res = await fetch(`${apiBase}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return NextResponse.json(
        { message: data.message ?? 'Invalid credentials' },
        { status: res.status },
      );
    }

    const { accessToken, refreshToken, expiresIn, user } = await res.json();

    if (user?.role !== 'admin') {
      return NextResponse.json(
        { message: 'This dashboard is for administrators only.' },
        { status: 403 },
      );
    }

    const accessMaxAge = Number(expiresIn) || 3600;
    const refreshMaxAge = 30 * 24 * 3600;
    const cookieStore = await cookies();

    cookieStore.set({
      name: TOKEN_COOKIE,
      value: accessToken,
      ...getCookieOptions(true, accessMaxAge),
    });

    if (refreshToken) {
      cookieStore.set({
        name: REFRESH_COOKIE,
        value: refreshToken,
        ...getCookieOptions(true, refreshMaxAge),
      });
    }

    const safeUser = {
      sub: user.sub,
      name: user.name,
      email: user.email,
      role: user.role,
    };

    cookieStore.set({
      name: USER_COOKIE,
      value: encodeURIComponent(JSON.stringify(safeUser)),
      ...getCookieOptions(false, refreshMaxAge),
    });

    return NextResponse.json({ success: true, user: safeUser });
  } catch (error: any) {
    return NextResponse.json(
      { message: error.message || 'Authentication server unreachable' },
      { status: 500 },
    );
  }
}
