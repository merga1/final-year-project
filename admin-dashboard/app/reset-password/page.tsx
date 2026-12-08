'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';

function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialToken = searchParams.get('token') ?? '';

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (initialToken) {
      setToken(initialToken);
    }
  }, [initialToken]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setSuccessMessage('');

    if (!token.trim()) {
      setError('Paste the reset token from your email.');
      return;
    }
    if (newPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token.trim(),
          newPassword,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Reset token is invalid or expired.');
        return;
      }

      setSuccessMessage(data.message ?? 'Password has been reset successfully.');
      setNewPassword('');
      setConfirmPassword('');
      setTimeout(() => {
        router.push('/login');
      }, 1800);
    } catch {
      setError('Could not reach the server. Is the backend running?');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="login-form">
      <label htmlFor="token">Reset Token</label>
      <input
        id="token"
        name="token"
        type="text"
        required
        value={token}
        onChange={(e) => setToken(e.target.value)}
        placeholder="Paste token from your reset email"
        style={{ fontFamily: 'monospace', fontSize: '0.85rem' }}
      />

      <label htmlFor="newPassword">New Password</label>
      <input
        id="newPassword"
        name="newPassword"
        type="password"
        required
        minLength={6}
        autoComplete="new-password"
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
        placeholder="Minimum 6 characters"
      />

      <label htmlFor="confirmPassword">Confirm New Password</label>
      <input
        id="confirmPassword"
        name="confirmPassword"
        type="password"
        required
        minLength={6}
        autoComplete="new-password"
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
        placeholder="Re-enter new password"
      />

      {error && <p className="login-error">{error}</p>}

      {successMessage && (
        <div
          style={{
            background: '#e6f7f2',
            color: '#14533f',
            border: '1px solid #99f6e4',
            borderRadius: 8,
            padding: '10px 12px',
            fontSize: '0.85rem',
            lineHeight: 1.5,
          }}
        >
          {successMessage} Redirecting to login…
        </div>
      )}

      <button type="submit" className="login-btn" disabled={loading || Boolean(successMessage)}>
        {loading ? 'Updating password…' : 'Reset Password'}
      </button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="login-page">
      <div className="login-card">
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12 }}>
          <svg width="64" height="74" viewBox="0 0 140 160">
            <path d="M 65,10 C 65,10 115,75 115,105 A 50,50 0 1,1 15,105 C 15,75 65,10 65,10 Z" fill="#1e6b52" />
            <circle cx="102" cy="40" r="9" fill="#cc7a42" />
            <path d="M 22,105 L 48,105 L 60,78 L 74,128 L 86,105 L 108,105" fill="none" stroke="#ffffff" strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h1 style={{ color: '#1e6b52', fontWeight: 800, letterSpacing: '-0.5px' }}>AquaSense</h1>
        <p className="login-org-subtitle" style={{ color: '#64748b', fontWeight: 600, letterSpacing: '1px' }}>
          SET NEW PASSWORD
        </p>
        <p className="login-subtitle">
          Choose a new password for your AquaSense account.
        </p>

        <Suspense fallback={<p className="login-subtitle">Loading reset form…</p>}>
          <ResetPasswordForm />
        </Suspense>

        <div
          style={{
            marginTop: 18,
            display: 'flex',
            justifyContent: 'space-between',
            fontSize: '0.85rem',
          }}
        >
          <Link href="/login" style={{ color: '#64748b', fontWeight: 600 }}>
            Back to Sign In
          </Link>
          <Link href="/forgot-password" style={{ color: '#1e6b52', fontWeight: 600 }}>
            Request new email
          </Link>
        </div>
      </div>
    </div>
  );
}
