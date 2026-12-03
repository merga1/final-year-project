'use client';

import { useState } from 'react';
import Link from 'next/link';
import { adminProxyFetch } from '../../lib/client-api';

const REPORT_TYPES = [
  { id: 'financial', label: 'Monthly Financial', hint: 'Bills, amounts, status' },
  { id: 'nrw', label: 'NRW Water Balance', hint: 'IWA NRW snapshots' },
  { id: 'consumption', label: 'Consumption', hint: 'Usage by billing period' },
  { id: 'water_quality', label: 'Water Quality', hint: 'Recent multi-parameter readings' },
  { id: 'technician_sla', label: 'Technician SLA', hint: 'Assignment & resolution rates' },
] as const;

function money(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return `ETB ${Number(n).toLocaleString()}`;
}

export function ReportsClient({ kpis }: { kpis: any }) {
  const now = new Date();
  const defaultPeriod = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const [periodKey, setPeriodKey] = useState(defaultPeriod);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  async function download(type: string, format: 'csv' | 'xlsx' | 'pdf') {
    setBusy(`${type}-${format}`);
    setError('');
    try {
      const qs = new URLSearchParams({ format });
      if (periodKey.trim()) qs.set('periodKey', periodKey.trim());
      const res = await adminProxyFetch(`/api/admin/reports/${type}/export?${qs.toString()}`);
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${type}-${periodKey || 'all'}.${format === 'xlsx' ? 'xlsx' : format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setError(e?.message ?? 'Export failed');
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="section-container">
      <div className="section-header-row" style={{ marginBottom: 16 }}>
        <div>
          <h2 className="section-main-title">Executive Reports & KPIs</h2>
          <p className="text-muted-sm">
            Export monthly financial, NRW, consumption, water-quality, and technician SLA reports as CSV, Excel, or PDF.
          </p>
        </div>
      </div>

      {error && <div className="form-error-alert">{error}</div>}

      <div className="stats-strip" style={{ marginBottom: 16 }}>
        <div className="stat-chip stat-chip-green">
          <span className="stat-chip-val">{money(kpis?.revenueCollectedEtb)}</span>
          <span className="stat-chip-label">Collected vs {money(kpis?.revenueBilledEtb)} billed</span>
        </div>
        <div className="stat-chip stat-chip-amber">
          <span className="stat-chip-val">{kpis?.activeNrwPercentage != null ? `${kpis.activeNrwPercentage}%` : '—'}</span>
          <span className="stat-chip-label">Active NRW {kpis?.activeNrwPeriodKey ? `(${kpis.activeNrwPeriodKey})` : ''}</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{kpis?.activeLeakAlerts ?? '—'}</span>
          <span className="stat-chip-label">Active Leak Alerts</span>
        </div>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{kpis?.meterOnlinePct != null ? `${kpis.meterOnlinePct}%` : '—'}</span>
          <span className="stat-chip-label">Meters Online ({kpis?.metersOnline ?? 0}/{kpis?.metersTotal ?? 0})</span>
        </div>
        <div className="stat-chip stat-chip-teal">
          <span className="stat-chip-val">{kpis?.ticketSlaPct != null ? `${kpis.ticketSlaPct}%` : '—'}</span>
          <span className="stat-chip-label">Ticket Resolution · {kpis?.openTickets ?? 0} open</span>
        </div>
      </div>

      <div className="detail-card" style={{ marginBottom: 16 }}>
        <h3 className="detail-card-subtitle">Export period filter</h3>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="search-input"
            style={{ maxWidth: 180 }}
            value={periodKey}
            onChange={(e) => setPeriodKey(e.target.value)}
            placeholder="YYYY-MM (optional)"
          />
          <span className="text-muted-sm">Applied to financial, NRW, and consumption exports when set.</span>
          <Link href="/nrw" className="back-link" style={{ fontSize: '0.82rem' }}>Open NRW Analytics</Link>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        {REPORT_TYPES.map((r) => (
          <div key={r.id} className="detail-card" style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <div>
              <strong style={{ fontSize: '0.95rem' }}>{r.label}</strong>
              <div className="text-muted-sm">{r.hint}</div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  className="btn-outline-gray"
                  style={{ fontSize: '0.78rem', textTransform: 'uppercase' }}
                  disabled={Boolean(busy)}
                  onClick={() => download(r.id, fmt)}
                >
                  {busy === `${r.id}-${fmt}` ? '…' : fmt}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
