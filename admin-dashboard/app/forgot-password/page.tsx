'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError('');
    setSentMessage('');
    setLoading(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.message ?? 'Could not request password reset.');
        return;
      }

      setSentMessage(
        data.message ??
          'If an account exists for that email, reset instructions have been sent.',
      );
    } catch {
      setError('Could not reach the server. Is the backend running?');
    } finally {
      setLoading(false);
    }
  }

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
          PASSWORD RECOVERY
        </p>
        <p className="login-subtitle">
          Enter your registered email address to receive a password reset link and token.
        </p>

        <form onSubmit={handleSubmit} className="login-form">
          <label htmlFor="email">Email address</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin2@gmail.com"
          />

          {error && <p className="login-error">{error}</p>}

          {sentMessage && (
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
              {sentMessage}
            </div>
          )}

          <button type="submit" className="login-btn" disabled={loading}>
            {loading ? 'Sending email…' : 'Send Reset Email'}
          </button>
        </form>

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
          <Link href="/reset-password" style={{ color: '#1e6b52', fontWeight: 600 }}>
            Already have a token?
          </Link>
        </div>
      </div>
    </div>
  );
}
