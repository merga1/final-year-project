'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { adminProxyFetch } from '../lib/client-api';

type AdminNotification = {
  id: string;
  type: string;
  title: string;
  message: string;
  relatedId?: string;
  read: boolean;
  createdAt: string;
};

function resolveNotificationRoute(item: AdminNotification): string | null {
  if (item.type.includes('ticket') && item.relatedId) {
    return `/support-tickets/${item.relatedId}`;
  }
  if (item.type.includes('payment')) return '/payments';
  if (
    item.type.includes('turbidity') ||
    item.type.includes('flow') ||
    item.type.includes('battery')
  ) {
    return '/alerts';
  }
  return null;
}

export function HeaderNotifications() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AdminNotification[]>([]);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const loadNotifications = useCallback(async (showSpinner = false) => {
    if (showSpinner) setLoading(true);
    setError('');
    try {
      const res = await adminProxyFetch('/api/notifications');
      if (res.status === 401) return;
      if (!res.ok) throw new Error('Could not load notifications');
      const data = await res.json();
      const list = Array.isArray(data?.items) ? data.items : [];
      setItems(list);
      setUnread(
        typeof data?.unread === 'number'
          ? data.unread
          : list.filter((n: AdminNotification) => !n.read).length,
      );
    } catch (err: any) {
      setError(err?.message || 'Failed to load notifications');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadNotifications(false);
    const id = setInterval(() => loadNotifications(false), 30000);
    return () => clearInterval(id);
  }, [loadNotifications]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  async function markRead(item: AdminNotification) {
    if (!item.read) {
      try {
        const res = await adminProxyFetch(`/api/notifications/${item.id}/read`, {
          method: 'PATCH',
          body: JSON.stringify({}),
        });
        if (res.ok) {
          setItems((prev) =>
            prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)),
          );
          setUnread((prev) => Math.max(0, prev - 1));
        }
      } catch {
        // Non-blocking
      }
    }
    const target = resolveNotificationRoute(item);
    if (target) {
      setOpen(false);
      router.push(target);
    }
  }

  async function markAllRead() {
    try {
      const res = await adminProxyFetch('/api/notifications/read-all', {
        method: 'PATCH',
        body: JSON.stringify({}),
      });
      if (res.ok) {
        setItems((prev) => prev.map((n) => ({ ...n, read: true })));
        setUnread(0);
      }
    } catch {
      setError('Could not mark all notifications as read');
    }
  }

  return (
    <div ref={menuRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => {
          const next = !open;
          setOpen(next);
          if (next) loadNotifications(true);
        }}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label="Notifications"
        title="Notifications"
        style={{
          position: 'relative',
          width: 38,
          height: 38,
          borderRadius: '50%',
          border: '1px solid #e2e8f0',
          backgroundColor: open ? '#f1f5f9' : '#ffffff',
          color: '#334155',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
        }}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unread > 0 && (
          <span
            style={{
              position: 'absolute',
              top: -4,
              right: -4,
              minWidth: 18,
              height: 18,
              padding: '0 5px',
              borderRadius: 999,
              backgroundColor: '#dc2626',
              color: '#ffffff',
              fontSize: '0.68rem',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              border: '2px solid #ffffff',
            }}
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          style={{
            position: 'absolute',
            top: 'calc(100% + 10px)',
            right: 0,
            width: 340,
            maxHeight: 420,
            backgroundColor: '#ffffff',
            borderRadius: 12,
            boxShadow:
              '0 12px 30px rgba(15, 23, 42, 0.16), 0 4px 8px rgba(15, 23, 42, 0.06)',
            border: '1px solid #e2e8f0',
            zIndex: 9999,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              padding: '12px 14px',
              borderBottom: '1px solid #f1f5f9',
              backgroundColor: '#f8fafc',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span
                style={{ fontWeight: 700, fontSize: '0.92rem', color: '#0f172a' }}
              >
                Notifications
              </span>
              {unread > 0 && (
                <span
                  style={{
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    background: '#fee2e2',
                    color: '#dc2626',
                    padding: '2px 7px',
                    borderRadius: 999,
                  }}
                >
                  {unread} new
                </span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <button
                type="button"
                onClick={markAllRead}
                disabled={unread === 0}
                style={{
                  background: 'none',
                  border: 'none',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  color: unread > 0 ? '#1e6b52' : '#94a3b8',
                  cursor: unread > 0 ? 'pointer' : 'default',
                  padding: 0,
                }}
              >
                Mark all read
              </button>
            </div>
          </div>

          <div style={{ overflowY: 'auto', maxHeight: 350 }}>
            {loading && items.length === 0 ? (
              <div
                style={{
                  padding: 24,
                  textAlign: 'center',
                  fontSize: '0.85rem',
                  color: '#64748b',
                }}
              >
                Loading notifications...
              </div>
            ) : error ? (
              <div
                style={{
                  padding: 18,
                  textAlign: 'center',
                  fontSize: '0.84rem',
                  color: '#dc2626',
                }}
              >
                {error}
              </div>
            ) : items.length === 0 ? (
              <div
                style={{
                  padding: 28,
                  textAlign: 'center',
                  fontSize: '0.85rem',
                  color: '#64748b',
                }}
              >
                No notifications yet.
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => markRead(item)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    border: 'none',
                    borderBottom: '1px solid #f1f5f9',
                    backgroundColor: item.read ? '#ffffff' : '#f0fdf4',
                    padding: '11px 14px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 10,
                  }}
                >
                  <span
                    style={{
                      width: 8,
                      height: 8,
                      borderRadius: '50%',
                      marginTop: 5,
                      flexShrink: 0,
                      backgroundColor: item.read ? 'transparent' : '#1e6b52',
                    }}
                  />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: '0.84rem',
                        fontWeight: item.read ? 600 : 700,
                        color: '#0f172a',
                      }}
                    >
                      {item.title}
                    </div>
                    <div
                      style={{
                        fontSize: '0.78rem',
                        color: '#475569',
                        marginTop: 2,
                        lineHeight: 1.35,
                      }}
                    >
                      {item.message}
                    </div>
                    <div
                      style={{
                        fontSize: '0.7rem',
                        color: '#94a3b8',
                        marginTop: 4,
                      }}
                    >
                      {item.createdAt
                        ? new Date(item.createdAt).toLocaleString()
                        : ''}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
