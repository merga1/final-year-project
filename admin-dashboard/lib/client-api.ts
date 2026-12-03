'use client';

/**
 * Browser-safe helper that routes authenticated admin requests through the Next.js
 * BFF proxy (`/api/proxy/...`) so the JWT stays inside HttpOnly cookies.
 */
export async function adminProxyFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body && typeof init.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`/api/proxy${normalized}`, {
    ...init,
    headers,
    credentials: 'same-origin',
    cache: 'no-store',
  });
}
