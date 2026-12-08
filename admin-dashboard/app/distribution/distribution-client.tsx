'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adminProxyFetch } from '../../lib/client-api';

type TabKey = 'sources' | 'reservoirs' | 'pumps' | 'pipelines' | 'leaks';

function StatusBadge({ status }: { status: string }) {
  const s = (status ?? '').toLowerCase();
  const danger = ['fault', 'overflow', 'offline', 'leaking', 'critical', 'high'].includes(s);
  const warn = ['low', 'maintenance', 'reported', 'verified', 'warning', 'medium', 'standby'].includes(s);
  const ok = ['operational', 'running', 'repaired', 'low'].includes(s) && !danger;
  const cls = danger ? 'status-danger' : warn ? 'status-warn' : ok || s === 'operational' || s === 'running' ? 'status-ok' : 'status-muted';
  return <span className={`status-badge ${cls}`}>{status || '—'}</span>;
}

function pct(level: number, max: number) {
  if (!max) return 0;
  return Math.round((level / max) * 1000) / 10;
}

export function DistributionClient({
  overview,
  sources: initialSources,
  reservoirs: initialReservoirs,
  pumps: initialPumps,
  pipelines: initialPipelines,
  leaks: initialLeaks,
}: {
  overview: any;
  sources: any[];
  reservoirs: any[];
  pumps: any[];
  pipelines: any[];
  leaks: any[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabKey>('sources');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [sourceForm, setSourceForm] = useState({
    name: '',
    sourceType: 'treatment_plant',
    operationalZone: 'Zone A',
    latitude: '',
    longitude: '',
    designCapacityLitersPerDay: '',
  });
  const [reservoirForm, setReservoirForm] = useState({
    name: '',
    operationalZone: 'Zone A',
    latitude: '',
    longitude: '',
    maxCapacityLiters: '',
    currentLevelLiters: '',
  });
  const [pumpForm, setPumpForm] = useState({
    name: '',
    pumpType: 'booster',
    operationalZone: 'Zone A',
    latitude: '',
    longitude: '',
    ratedFlowLpm: '',
    status: 'standby',
  });
  const [pipelineForm, setPipelineForm] = useState({
    name: '',
    code: '',
    operationalZone: 'Zone A',
    material: 'DI',
    diameterMm: '',
    pathText: '',
  });
  const [leakForm, setLeakForm] = useState({
    pipelineId: '',
    operationalZone: 'Zone A',
    latitude: '',
    longitude: '',
    severity: 'medium',
    estimatedLossLitersPerHour: '',
    description: '',
  });
  const [levelForms, setLevelForms] = useState<Record<string, string>>({});
  const [volumeForms, setVolumeForms] = useState<Record<string, string>>({});

  async function postJson(path: string, body: any) {
    setBusy(true);
    setError('');
    try {
      const res = await adminProxyFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message || `Request failed (${res.status})`);
      }
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  async function patchJson(path: string, body: any) {
    setBusy(true);
    setError('');
    try {
      const res = await adminProxyFetch(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message || `Request failed (${res.status})`);
      }
      router.refresh();
    } catch (e: any) {
      setError(e?.message ?? 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ key: TabKey; label: string; count: number }> = [
    { key: 'sources', label: 'Water Sources', count: initialSources.length },
    { key: 'reservoirs', label: 'Reservoirs', count: initialReservoirs.length },
    { key: 'pumps', label: 'Pumps', count: initialPumps.length },
    { key: 'pipelines', label: 'Pipelines', count: initialPipelines.length },
    { key: 'leaks', label: 'Leak Reports', count: initialLeaks.length },
  ];

  return (
    <div className="section-container">
      <div className="section-header-row" style={{ marginBottom: 16 }}>
        <div>
          <h2 className="section-main-title">Water Distribution Network</h2>
          <p className="text-muted-sm">
            Manage sources, tanks, pumps, pipelines, and physical leak reports. Assets with coordinates appear on the{' '}
            <Link href="/gis" className="link-mono">GIS map</Link>.
          </p>
        </div>
      </div>

      {error && <div className="form-error-alert">{error}</div>}

      <div className="stats-strip" style={{ marginBottom: 16 }}>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{overview?.sources ?? initialSources.length}</span>
          <span className="stat-chip-label">Sources</span>
        </div>
        <div className="stat-chip stat-chip-amber">
          <span className="stat-chip-val">{overview?.reservoirsLow ?? 0}</span>
          <span className="stat-chip-label">Low Reservoirs</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{overview?.pumpsFault ?? 0}</span>
          <span className="stat-chip-label">Faulted Pumps</span>
        </div>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{overview?.pipelines ?? initialPipelines.length}</span>
          <span className="stat-chip-label">Pipelines</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{overview?.openLeaks ?? 0}</span>
          <span className="stat-chip-label">Open Leaks</span>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            className={tab === t.key ? 'btn-primary-blue' : 'btn-outline-gray'}
            onClick={() => setTab(t.key)}
            style={{ fontSize: '0.82rem' }}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {tab === 'sources' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Register Water Source</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              <input className="search-input" placeholder="Name" value={sourceForm.name} onChange={(e) => setSourceForm({ ...sourceForm, name: e.target.value })} />
              <select className="filter-select" value={sourceForm.sourceType} onChange={(e) => setSourceForm({ ...sourceForm, sourceType: e.target.value })}>
                <option value="treatment_plant">Treatment Plant</option>
                <option value="borehole">Borehole</option>
                <option value="reservoir_raw">Raw Reservoir</option>
                <option value="spring">Spring</option>
                <option value="other">Other</option>
              </select>
              <input className="search-input" placeholder="Zone" value={sourceForm.operationalZone} onChange={(e) => setSourceForm({ ...sourceForm, operationalZone: e.target.value })} />
              <input className="search-input" placeholder="Latitude" value={sourceForm.latitude} onChange={(e) => setSourceForm({ ...sourceForm, latitude: e.target.value })} />
              <input className="search-input" placeholder="Longitude" value={sourceForm.longitude} onChange={(e) => setSourceForm({ ...sourceForm, longitude: e.target.value })} />
              <input className="search-input" placeholder="Design L/day" value={sourceForm.designCapacityLitersPerDay} onChange={(e) => setSourceForm({ ...sourceForm, designCapacityLitersPerDay: e.target.value })} />
            </div>
            <button
              type="button"
              className="btn-primary-blue"
              style={{ marginTop: 10 }}
              disabled={busy || !sourceForm.name.trim()}
              onClick={() =>
                postJson('/api/admin/distribution/sources', {
                  name: sourceForm.name,
                  sourceType: sourceForm.sourceType,
                  operationalZone: sourceForm.operationalZone || null,
                  latitude: sourceForm.latitude ? Number(sourceForm.latitude) : null,
                  longitude: sourceForm.longitude ? Number(sourceForm.longitude) : null,
                  designCapacityLitersPerDay: sourceForm.designCapacityLitersPerDay
                    ? Number(sourceForm.designCapacityLitersPerDay)
                    : null,
                }).then(() =>
                  setSourceForm({
                    name: '',
                    sourceType: 'treatment_plant',
                    operationalZone: 'Zone A',
                    latitude: '',
                    longitude: '',
                    designCapacityLitersPerDay: '',
                  }),
                )
              }
            >
              Add Source
            </button>
          </div>

          <div className="detail-card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Zone</th>
                  <th>Capacity L/day</th>
                  <th>Status</th>
                  <th>Log Volume</th>
                </tr>
              </thead>
              <tbody>
                {initialSources.map((s) => (
                  <tr key={s.id}>
                    <td><strong>{s.name}</strong></td>
                    <td>{s.sourceType}</td>
                    <td>{s.operationalZone ?? '—'}</td>
                    <td>{s.designCapacityLitersPerDay?.toLocaleString?.() ?? '—'}</td>
                    <td><StatusBadge status={s.status} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="search-input"
                          style={{ width: 110 }}
                          placeholder="Liters"
                          value={volumeForms[s.id] ?? ''}
                          onChange={(e) => setVolumeForms({ ...volumeForms, [s.id]: e.target.value })}
                        />
                        <button
                          type="button"
                          className="btn-outline-gray"
                          disabled={busy || !volumeForms[s.id]}
                          onClick={() => {
                            const end = new Date();
                            const start = new Date(end.getTime() - 24 * 3600_000);
                            return postJson(`/api/admin/distribution/sources/${s.id}/logs`, {
                              volumeSuppliedLiters: Number(volumeForms[s.id]),
                              periodStart: start.toISOString(),
                              periodEnd: end.toISOString(),
                              entryMode: 'manual',
                            }).then(() => setVolumeForms({ ...volumeForms, [s.id]: '' }));
                          }}
                        >
                          Log
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {initialSources.length === 0 && (
                  <tr><td colSpan={6} className="text-muted-sm">No water sources registered yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'reservoirs' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Add Reservoir / Tank</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              <input className="search-input" placeholder="Name" value={reservoirForm.name} onChange={(e) => setReservoirForm({ ...reservoirForm, name: e.target.value })} />
              <input className="search-input" placeholder="Zone" value={reservoirForm.operationalZone} onChange={(e) => setReservoirForm({ ...reservoirForm, operationalZone: e.target.value })} />
              <input className="search-input" placeholder="Max capacity (L)" value={reservoirForm.maxCapacityLiters} onChange={(e) => setReservoirForm({ ...reservoirForm, maxCapacityLiters: e.target.value })} />
              <input className="search-input" placeholder="Current level (L)" value={reservoirForm.currentLevelLiters} onChange={(e) => setReservoirForm({ ...reservoirForm, currentLevelLiters: e.target.value })} />
              <input className="search-input" placeholder="Latitude" value={reservoirForm.latitude} onChange={(e) => setReservoirForm({ ...reservoirForm, latitude: e.target.value })} />
              <input className="search-input" placeholder="Longitude" value={reservoirForm.longitude} onChange={(e) => setReservoirForm({ ...reservoirForm, longitude: e.target.value })} />
            </div>
            <button
              type="button"
              className="btn-primary-blue"
              style={{ marginTop: 10 }}
              disabled={busy || !reservoirForm.name.trim() || !reservoirForm.maxCapacityLiters}
              onClick={() =>
                postJson('/api/admin/distribution/reservoirs', {
                  name: reservoirForm.name,
                  operationalZone: reservoirForm.operationalZone || null,
                  maxCapacityLiters: Number(reservoirForm.maxCapacityLiters),
                  currentLevelLiters: Number(reservoirForm.currentLevelLiters || 0),
                  latitude: reservoirForm.latitude ? Number(reservoirForm.latitude) : null,
                  longitude: reservoirForm.longitude ? Number(reservoirForm.longitude) : null,
                }).then(() =>
                  setReservoirForm({
                    name: '',
                    operationalZone: 'Zone A',
                    latitude: '',
                    longitude: '',
                    maxCapacityLiters: '',
                    currentLevelLiters: '',
                  }),
                )
              }
            >
              Add Reservoir
            </button>
          </div>

          <div className="detail-card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Zone</th>
                  <th>Level</th>
                  <th>Status</th>
                  <th>Update Level</th>
                </tr>
              </thead>
              <tbody>
                {initialReservoirs.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.name}</strong></td>
                    <td>{r.operationalZone ?? '—'}</td>
                    <td>
                      {r.currentLevelLiters?.toLocaleString?.() ?? 0} / {r.maxCapacityLiters?.toLocaleString?.()} L
                      <span className="text-muted-sm"> ({pct(r.currentLevelLiters, r.maxCapacityLiters)}%)</span>
                    </td>
                    <td><StatusBadge status={r.status} /></td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input
                          className="search-input"
                          style={{ width: 110 }}
                          placeholder="Liters"
                          value={levelForms[r.id] ?? ''}
                          onChange={(e) => setLevelForms({ ...levelForms, [r.id]: e.target.value })}
                        />
                        <button
                          type="button"
                          className="btn-outline-gray"
                          disabled={busy || !levelForms[r.id]}
                          onClick={() =>
                            postJson(`/api/admin/distribution/reservoirs/${r.id}/levels`, {
                              levelLiters: Number(levelForms[r.id]),
                              entryMode: 'manual',
                            }).then(() => setLevelForms({ ...levelForms, [r.id]: '' }))
                          }
                        >
                          Save
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {initialReservoirs.length === 0 && (
                  <tr><td colSpan={5} className="text-muted-sm">No reservoirs registered yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pumps' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Register Pump</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              <input className="search-input" placeholder="Name" value={pumpForm.name} onChange={(e) => setPumpForm({ ...pumpForm, name: e.target.value })} />
              <select className="filter-select" value={pumpForm.pumpType} onChange={(e) => setPumpForm({ ...pumpForm, pumpType: e.target.value })}>
                <option value="booster">Booster</option>
                <option value="transfer">Transfer</option>
                <option value="well">Well</option>
                <option value="other">Other</option>
              </select>
              <select className="filter-select" value={pumpForm.status} onChange={(e) => setPumpForm({ ...pumpForm, status: e.target.value })}>
                <option value="standby">Standby</option>
                <option value="running">Running</option>
                <option value="fault">Fault</option>
                <option value="maintenance">Maintenance</option>
              </select>
              <input className="search-input" placeholder="Zone" value={pumpForm.operationalZone} onChange={(e) => setPumpForm({ ...pumpForm, operationalZone: e.target.value })} />
              <input className="search-input" placeholder="Rated L/min" value={pumpForm.ratedFlowLpm} onChange={(e) => setPumpForm({ ...pumpForm, ratedFlowLpm: e.target.value })} />
              <input className="search-input" placeholder="Latitude" value={pumpForm.latitude} onChange={(e) => setPumpForm({ ...pumpForm, latitude: e.target.value })} />
              <input className="search-input" placeholder="Longitude" value={pumpForm.longitude} onChange={(e) => setPumpForm({ ...pumpForm, longitude: e.target.value })} />
            </div>
            <button
              type="button"
              className="btn-primary-blue"
              style={{ marginTop: 10 }}
              disabled={busy || !pumpForm.name.trim()}
              onClick={() =>
                postJson('/api/admin/distribution/pumps', {
                  name: pumpForm.name,
                  pumpType: pumpForm.pumpType,
                  status: pumpForm.status,
                  operationalZone: pumpForm.operationalZone || null,
                  ratedFlowLpm: pumpForm.ratedFlowLpm ? Number(pumpForm.ratedFlowLpm) : null,
                  latitude: pumpForm.latitude ? Number(pumpForm.latitude) : null,
                  longitude: pumpForm.longitude ? Number(pumpForm.longitude) : null,
                }).then(() =>
                  setPumpForm({
                    name: '',
                    pumpType: 'booster',
                    operationalZone: 'Zone A',
                    latitude: '',
                    longitude: '',
                    ratedFlowLpm: '',
                    status: 'standby',
                  }),
                )
              }
            >
              Add Pump
            </button>
          </div>

          <div className="detail-card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Type</th>
                  <th>Zone</th>
                  <th>Rated Flow</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {initialPumps.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong></td>
                    <td>{p.pumpType}</td>
                    <td>{p.operationalZone ?? '—'}</td>
                    <td>{p.ratedFlowLpm != null ? `${p.ratedFlowLpm} L/min` : '—'}</td>
                    <td><StatusBadge status={p.status} /></td>
                    <td style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(['running', 'standby', 'fault', 'maintenance'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          className="btn-outline-gray"
                          style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                          disabled={busy || p.status === st}
                          onClick={() => patchJson(`/api/admin/distribution/pumps/${p.id}`, { status: st })}
                        >
                          {st}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn-outline-gray"
                        style={{ fontSize: '0.72rem', padding: '2px 8px' }}
                        disabled={busy}
                        onClick={() =>
                          postJson(`/api/admin/distribution/pumps/${p.id}/maintenance`, {
                            maintenanceType: 'inspection',
                            description: 'Admin-logged inspection',
                            setStatus: 'maintenance',
                          })
                        }
                      >
                        Log maint.
                      </button>
                    </td>
                  </tr>
                ))}
                {initialPumps.length === 0 && (
                  <tr><td colSpan={6} className="text-muted-sm">No pumps registered yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'pipelines' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Add Pipeline Segment</h3>
            <p className="text-muted-sm" style={{ marginBottom: 8 }}>
              Path format: one <code>lat,lng</code> pair per line (minimum 2 points).
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              <input className="search-input" placeholder="Name" value={pipelineForm.name} onChange={(e) => setPipelineForm({ ...pipelineForm, name: e.target.value })} />
              <input className="search-input" placeholder="Code (e.g. PIPE-A-01)" value={pipelineForm.code} onChange={(e) => setPipelineForm({ ...pipelineForm, code: e.target.value })} />
              <input className="search-input" placeholder="Zone" value={pipelineForm.operationalZone} onChange={(e) => setPipelineForm({ ...pipelineForm, operationalZone: e.target.value })} />
              <input className="search-input" placeholder="Material" value={pipelineForm.material} onChange={(e) => setPipelineForm({ ...pipelineForm, material: e.target.value })} />
              <input className="search-input" placeholder="Diameter mm" value={pipelineForm.diameterMm} onChange={(e) => setPipelineForm({ ...pipelineForm, diameterMm: e.target.value })} />
            </div>
            <textarea
              className="search-input"
              style={{ width: '100%', minHeight: 90, marginTop: 10 }}
              placeholder={'9.03,38.79\n9.02,38.78\n9.01,38.77'}
              value={pipelineForm.pathText}
              onChange={(e) => setPipelineForm({ ...pipelineForm, pathText: e.target.value })}
            />
            <button
              type="button"
              className="btn-primary-blue"
              style={{ marginTop: 10 }}
              disabled={busy || !pipelineForm.name.trim() || !pipelineForm.code.trim()}
              onClick={() => {
                const pathCoordinates = pipelineForm.pathText
                  .split('\n')
                  .map((line) => line.trim())
                  .filter(Boolean)
                  .map((line) => {
                    const [lat, lng] = line.split(',').map((x) => Number(x.trim()));
                    return [lat, lng] as [number, number];
                  });
                return postJson('/api/admin/distribution/pipelines', {
                  name: pipelineForm.name,
                  code: pipelineForm.code,
                  operationalZone: pipelineForm.operationalZone || null,
                  material: pipelineForm.material || null,
                  diameterMm: pipelineForm.diameterMm ? Number(pipelineForm.diameterMm) : null,
                  pathCoordinates,
                }).then(() =>
                  setPipelineForm({
                    name: '',
                    code: '',
                    operationalZone: 'Zone A',
                    material: 'DI',
                    diameterMm: '',
                    pathText: '',
                  }),
                );
              }}
            >
              Add Pipeline
            </button>
          </div>

          <div className="detail-card" style={{ overflowX: 'auto' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, gap: 10, flexWrap: 'wrap' }}>
              <h3 className="detail-card-subtitle" style={{ margin: 0 }}>Distribution Mains & Service Laterals</h3>
              <Link href="/gis" className="btn-outline-gray" style={{ textDecoration: 'none', fontSize: '0.82rem' }}>
                Auto-Route All Devices Along Roads in GIS →
              </Link>
            </div>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th>Tier</th>
                  <th>Zone</th>
                  <th>Diameter</th>
                  <th>Points</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {initialPipelines.map((p) => (
                  <tr key={p.id}>
                    <td className="link-mono">{p.code}</td>
                    <td>{p.name}</td>
                    <td>
                      <span className="status-badge status-info" style={{ fontSize: '0.72rem' }}>
                        {p.pipelineTier === 'service_lateral' ? 'House Lateral' : p.pipelineTier === 'secondary' ? 'Feeder' : 'Road Main'}
                      </span>
                    </td>
                    <td>{p.operationalZone ?? '—'}</td>
                    <td>{p.diameterMm != null ? `${p.diameterMm} mm` : '—'}</td>
                    <td>{Array.isArray(p.pathCoordinates) ? p.pathCoordinates.length : 0}</td>
                    <td><StatusBadge status={p.status} /></td>
                  </tr>
                ))}
                {initialPipelines.length === 0 && (
                  <tr><td colSpan={7} className="text-muted-sm">No pipelines registered yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'leaks' && (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Report Physical Leak</h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(160px,1fr))', gap: 10 }}>
              <select
                className="filter-select"
                value={leakForm.pipelineId}
                onChange={(e) => setLeakForm({ ...leakForm, pipelineId: e.target.value })}
              >
                <option value="">No pipeline link</option>
                {initialPipelines.map((p) => (
                  <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
                ))}
              </select>
              <select className="filter-select" value={leakForm.severity} onChange={(e) => setLeakForm({ ...leakForm, severity: e.target.value })}>
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
              <input className="search-input" placeholder="Zone" value={leakForm.operationalZone} onChange={(e) => setLeakForm({ ...leakForm, operationalZone: e.target.value })} />
              <input className="search-input" placeholder="Latitude" value={leakForm.latitude} onChange={(e) => setLeakForm({ ...leakForm, latitude: e.target.value })} />
              <input className="search-input" placeholder="Longitude" value={leakForm.longitude} onChange={(e) => setLeakForm({ ...leakForm, longitude: e.target.value })} />
              <input className="search-input" placeholder="Loss L/hour" value={leakForm.estimatedLossLitersPerHour} onChange={(e) => setLeakForm({ ...leakForm, estimatedLossLitersPerHour: e.target.value })} />
            </div>
            <input
              className="search-input"
              style={{ width: '100%', marginTop: 10 }}
              placeholder="Description"
              value={leakForm.description}
              onChange={(e) => setLeakForm({ ...leakForm, description: e.target.value })}
            />
            <button
              type="button"
              className="btn-primary-blue"
              style={{ marginTop: 10 }}
              disabled={busy || !leakForm.latitude || !leakForm.longitude}
              onClick={() =>
                postJson('/api/admin/distribution/leaks', {
                  pipelineId: leakForm.pipelineId || null,
                  operationalZone: leakForm.operationalZone || null,
                  latitude: Number(leakForm.latitude),
                  longitude: Number(leakForm.longitude),
                  severity: leakForm.severity,
                  estimatedLossLitersPerHour: leakForm.estimatedLossLitersPerHour
                    ? Number(leakForm.estimatedLossLitersPerHour)
                    : null,
                  description: leakForm.description || null,
                }).then(() =>
                  setLeakForm({
                    pipelineId: '',
                    operationalZone: 'Zone A',
                    latitude: '',
                    longitude: '',
                    severity: 'medium',
                    estimatedLossLitersPerHour: '',
                    description: '',
                  }),
                )
              }
            >
              Report Leak
            </button>
          </div>

          <div className="detail-card" style={{ overflowX: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Reported</th>
                  <th>Zone</th>
                  <th>Severity</th>
                  <th>Loss L/h</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {initialLeaks.map((l) => (
                  <tr key={l.id}>
                    <td>{l.reportedAt ? new Date(l.reportedAt).toLocaleString() : '—'}</td>
                    <td>{l.operationalZone ?? '—'}</td>
                    <td><StatusBadge status={l.severity} /></td>
                    <td>{l.estimatedLossLitersPerHour ?? '—'}</td>
                    <td><StatusBadge status={l.status} /></td>
                    <td style={{ display: 'flex', gap: 6 }}>
                      {l.status !== 'verified' && l.status !== 'repaired' && (
                        <button type="button" className="btn-outline-gray" style={{ fontSize: '0.72rem' }} disabled={busy}
                          onClick={() => patchJson(`/api/admin/distribution/leaks/${l.id}`, { status: 'verified' })}>
                          Verify
                        </button>
                      )}
                      {l.status !== 'repaired' && (
                        <button type="button" className="btn-outline-gray" style={{ fontSize: '0.72rem' }} disabled={busy}
                          onClick={() => patchJson(`/api/admin/distribution/leaks/${l.id}`, { status: 'repaired' })}>
                          Mark repaired
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {initialLeaks.length === 0 && (
                  <tr><td colSpan={6} className="text-muted-sm">No leak reports yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
