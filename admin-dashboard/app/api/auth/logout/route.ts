import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import {
  TOKEN_COOKIE,
  REFRESH_COOKIE,
  USER_COOKIE,
  getBackendBaseUrl,
} from '../../../../lib/auth';

export async function POST() {
  const cookieStore = await cookies();
  const accessToken = cookieStore.get(TOKEN_COOKIE)?.value;
  const refreshToken = cookieStore.get(REFRESH_COOKIE)?.value;

  if (accessToken) {
    const apiBase = getBackendBaseUrl();
    await fetch(`${apiBase}/auth/logout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(refreshToken ? { refreshToken } : {}),
    }).catch(() => undefined);
  }

  cookieStore.delete(TOKEN_COOKIE);
  cookieStore.delete(REFRESH_COOKIE);
  cookieStore.delete(USER_COOKIE);

  return NextResponse.json({ success: true });
}
