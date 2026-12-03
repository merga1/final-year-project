'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  Legend,
  BarChart,
  Bar,
  Cell,
} from 'recharts';
import { adminProxyFetch } from '../../lib/client-api';
import { calculateWaterBalance } from '../../lib/nrw-formula';

function fmtLiters(n: number) {
  if (n == null || Number.isNaN(n)) return '—';
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} ML`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)} kL`;
  return `${Math.round(n)} L`;
}

export function NrwClient({
  reports,
  trends,
  hotspots,
}: {
  reports: any[];
  trends: { points?: any[]; formula?: any };
  hotspots: { periodKey?: string | null; hotspots?: any[] };
}) {
  const router = useRouter();
  const now = new Date();
  const defaultPeriod = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

  const [periodType, setPeriodType] = useState<'monthly' | 'yearly'>('monthly');
  const [periodKey, setPeriodKey] = useState(defaultPeriod);
  const [unbilled, setUnbilled] = useState('0');
  const [includeZones, setIncludeZones] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState({
    systemInputLiters: '1000000',
    billedAuthorizedLiters: '780000',
    unbilledAuthorizedLiters: '20000',
    physicalLossesEstimateLiters: '90000',
  });

  const livePreview = useMemo(
    () =>
      calculateWaterBalance({
        systemInputLiters: Number(preview.systemInputLiters) || 0,
        billedAuthorizedLiters: Number(preview.billedAuthorizedLiters) || 0,
        unbilledAuthorizedLiters: Number(preview.unbilledAuthorizedLiters) || 0,
        physicalLossesEstimateLiters: Number(preview.physicalLossesEstimateLiters) || 0,
      }),
    [preview],
  );

  const latestUtility = useMemo(() => {
    const rows = (reports ?? []).filter((r) => !r.operationalZone);
    return [...rows].sort((a, b) => String(b.periodKey).localeCompare(String(a.periodKey)))[0] ?? null;
  }, [reports]);

  const trendPoints = trends?.points ?? [];
  const hotspotRows = hotspots?.hotspots ?? [];

  async function runCalculate() {
    setBusy(true);
    setError('');
    try {
      const res = await adminProxyFetch('/api/admin/nrw/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          periodType,
          periodKey,
          unbilledAuthorizedLiters: Number(unbilled) || 0,
          includeZoneBreakdown: includeZones,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message || `Calculate failed (${res.status})`);
      }
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? 'Calculate failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="section-container">
      <div className="section-header-row" style={{ marginBottom: 16 }}>
        <div>
          <h2 className="section-main-title">Non-Revenue Water Analytics</h2>
          <p className="text-muted-sm">
            IWA-aligned water balance: NRW = System Input − Billed Authorized Consumption.
            Formulas are identical in backend and this UI.
          </p>
        </div>
      </div>

      {error && <div className="form-error-alert">{error}</div>}

      <div className="stats-strip" style={{ marginBottom: 16 }}>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{latestUtility ? `${latestUtility.nrwPercentage}%` : '—'}</span>
          <span className="stat-chip-label">Latest NRW %</span>
        </div>
        <div className="stat-chip stat-chip-amber">
          <span className="stat-chip-val">{latestUtility ? fmtLiters(latestUtility.nrwLiters) : '—'}</span>
          <span className="stat-chip-label">NRW Volume</span>
        </div>
        <div className="stat-chip stat-chip-green">
          <span className="stat-chip-val">{latestUtility ? fmtLiters(latestUtility.billedAuthorizedLiters) : '—'}</span>
          <span className="stat-chip-label">Billed Authorized</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{latestUtility ? fmtLiters(latestUtility.physicalLossesLiters) : '—'}</span>
          <span className="stat-chip-label">Physical Losses</span>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr)', gap: 16, marginBottom: 16 }}>
        <div className="detail-card">
          <h3 className="detail-card-subtitle">Calculate Period Snapshot</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10 }}>
            <select className="filter-select" value={periodType} onChange={(e) => {
              const next = e.target.value as 'monthly' | 'yearly';
              setPeriodType(next);
              setPeriodKey(next === 'yearly' ? String(now.getUTCFullYear()) : defaultPeriod);
            }}>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
            <input
              className="search-input"
              value={periodKey}
              onChange={(e) => setPeriodKey(e.target.value)}
              placeholder={periodType === 'monthly' ? 'YYYY-MM' : 'YYYY'}
            />
            <input
              className="search-input"
              value={unbilled}
              onChange={(e) => setUnbilled(e.target.value)}
              placeholder="Unbilled authorized (L)"
            />
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10, fontSize: '0.84rem' }}>
            <input type="checkbox" checked={includeZones} onChange={(e) => setIncludeZones(e.target.checked)} />
            Also compute per-zone hotspot breakdown
          </label>
          <div style={{ marginTop: 12 }}>
            <button type="button" className="btn-primary-blue" disabled={busy || !periodKey.trim()} onClick={runCalculate}>
              {busy ? 'Calculating…' : 'Run Water Balance'}
            </button>
          </div>
          <p className="text-muted-sm" style={{ marginTop: 10 }}>
            System input is summed from water source volume logs; billed volume from bills;
            physical losses estimated from open leak reports × active hours.
          </p>
        </div>

        <div className="detail-card">
          <h3 className="detail-card-subtitle">Live Formula Preview (client-side)</h3>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            {(
              [
                ['systemInputLiters', 'System Input L'],
                ['billedAuthorizedLiters', 'Billed Authorized L'],
                ['unbilledAuthorizedLiters', 'Unbilled Authorized L'],
                ['physicalLossesEstimateLiters', 'Physical Loss Est. L'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} style={{ fontSize: '0.78rem', color: '#475569' }}>
                {label}
                <input
                  className="search-input"
                  style={{ width: '100%', marginTop: 4 }}
                  value={(preview as any)[key]}
                  onChange={(e) => setPreview({ ...preview, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <div style={{ marginTop: 12, fontSize: '0.86rem', display: 'grid', gap: 4 }}>
            <div>NRW volume: <b>{fmtLiters(livePreview.nrwLiters)}</b></div>
            <div>NRW %: <b>{livePreview.nrwPercentage}%</b></div>
            <div>Apparent losses: <b>{fmtLiters(livePreview.apparentLossesLiters)}</b></div>
            <div>Physical losses: <b>{fmtLiters(livePreview.physicalLossesLiters)}</b></div>
          </div>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.4fr) minmax(0,1fr)', gap: 16, marginBottom: 16 }}>
        <div className="detail-card">
          <h3 className="detail-card-subtitle">NRW % Trend (utility-wide)</h3>
          <div style={{ width: '100%', height: 280 }}>
            {trendPoints.length === 0 ? (
              <p className="text-muted-sm">No saved snapshots yet — run a calculation to populate trends.</p>
            ) : (
              <ResponsiveContainer>
                <LineChart data={trendPoints}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="periodKey" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit="%" />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="nrwPercentage" name="NRW %" stroke="#b45309" strokeWidth={2.5} dot />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="detail-card">
          <h3 className="detail-card-subtitle">
            Zone Hotspots {hotspots?.periodKey ? `(${hotspots.periodKey})` : ''}
          </h3>
          <div style={{ width: '100%', height: 280 }}>
            {hotspotRows.length === 0 ? (
              <p className="text-muted-sm">No zone breakdown yet. Enable zone breakdown when calculating.</p>
            ) : (
              <ResponsiveContainer>
                <BarChart data={hotspotRows}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="operationalZone" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit="%" />
                  <Tooltip />
                  <Bar dataKey="nrwPercentage" name="NRW %">
                    {hotspotRows.map((row: any, idx: number) => (
                      <Cell
                        key={row.operationalZone ?? idx}
                        fill={row.nrwPercentage >= 35 ? '#dc2626' : row.nrwPercentage >= 25 ? '#d97706' : '#059669'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      <div className="detail-card" style={{ overflowX: 'auto' }}>
        <h3 className="detail-card-subtitle">Saved NRW Reports</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Period</th>
              <th>Zone</th>
              <th>System Input</th>
              <th>Billed</th>
              <th>Unbilled</th>
              <th>Apparent</th>
              <th>Physical</th>
              <th>NRW</th>
              <th>NRW %</th>
            </tr>
          </thead>
          <tbody>
            {(reports ?? []).map((r) => (
              <tr key={r.id}>
                <td>{r.periodType}/{r.periodKey}</td>
                <td>{r.operationalZone ?? 'Utility-wide'}</td>
                <td>{fmtLiters(r.systemInputLiters)}</td>
                <td>{fmtLiters(r.billedAuthorizedLiters)}</td>
                <td>{fmtLiters(r.unbilledAuthorizedLiters)}</td>
                <td>{fmtLiters(r.apparentLossesLiters)}</td>
                <td>{fmtLiters(r.physicalLossesLiters)}</td>
                <td>{fmtLiters(r.nrwLiters)}</td>
                <td><strong>{r.nrwPercentage}%</strong></td>
              </tr>
            ))}
            {(!reports || reports.length === 0) && (
              <tr><td colSpan={9} className="text-muted-sm">No NRW reports saved yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
