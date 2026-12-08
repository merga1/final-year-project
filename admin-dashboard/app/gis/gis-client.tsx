'use client';

import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useCallback, useState } from 'react';
import { adminProxyFetch } from '../../lib/client-api';
import { buildBrowserOsrmNetwork, type BrowserNetworkNode } from './osrm-network';
import type {
  GisAlertMarker,
  GisDeviceMarker,
  GisLeakMarker,
  GisPipelineFeature,
  GisPumpMarker,
  GisReservoirMarker,
  GisTechnicianMarker,
  SelectedGisFeature,
} from './leaflet-map';

const LeafletGisMap = dynamic(
  () => import('./leaflet-map').then((m) => m.LeafletGisMap),
  {
    ssr: false,
    loading: () => (
      <div style={{ height: 500, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', borderRadius: 10, border: '1px solid #e2e8f0', color: '#64748b' }}>
        Loading interactive GIS map...
      </div>
    ),
  },
);

export interface GisOverviewData {
  center: { latitude: number; longitude: number };
  zones: string[];
  stats: {
    totalDevices: number;
    plottedDevices: number;
    unplottedDevices: number;
    onlineCount: number;
    warningCount: number;
    offlineCount: number;
    unacknowledgedAlerts: number;
    activeTechnicians: number;
  };
  devices: GisDeviceMarker[];
  unplotted: Array<{
    id: string;
    meterId: string;
    zone: string;
    customerId: string | null;
    customerName: string | null;
    connectivity: string;
  }>;
  alerts: GisAlertMarker[];
  technicians: GisTechnicianMarker[];
  reservoirs?: GisReservoirMarker[];
  pumps?: GisPumpMarker[];
  pipelines?: GisPipelineFeature[];
  leaks?: GisLeakMarker[];
}

export function GisClient({
  initialData,
  initialError = '',
}: {
  initialData: GisOverviewData;
  initialError?: string;
}) {
  const [data, setData] = useState<GisOverviewData>(initialData);
  const [zone, setZone] = useState('all');
  const [connectivity, setConnectivity] = useState('ALL');
  const [onlyAlerts, setOnlyAlerts] = useState(false);
  const [search, setSearch] = useState('');
  const [showMeters, setShowMeters] = useState(true);
  const [showAlerts, setShowAlerts] = useState(true);
  const [showTechnicians, setShowTechnicians] = useState(true);
  const [showReservoirs, setShowReservoirs] = useState(true);
  const [showPumps, setShowPumps] = useState(true);
  const [showPipelines, setShowPipelines] = useState(true);
  const [showLeaks, setShowLeaks] = useState(true);
  const [selected, setSelected] = useState<SelectedGisFeature>(null);
  const [loading, setLoading] = useState(false);
  const [routingBusy, setRoutingBusy] = useState(false);
  const [routingMsg, setRoutingMsg] = useState('');
  const [error, setError] = useState(initialError);

  const refreshMap = useCallback(
    async (nextZone = zone, nextConn = connectivity, nextOnlyAlerts = onlyAlerts) => {
      setLoading(true);
      setError('');
      try {
        const qs = new URLSearchParams();
        if (nextZone !== 'all') qs.set('zone', nextZone);
        if (nextConn !== 'ALL') qs.set('connectivity', nextConn);
        if (nextOnlyAlerts) qs.set('onlyAlerts', 'true');
        const suffix = qs.toString() ? `?${qs.toString()}` : '';
        const res = await adminProxyFetch(`/api/admin/gis/overview${suffix}`);
        if (!res.ok) {
          if (res.status === 404) {
            throw new Error(
              'GIS API not found on the live backend (404). Redeploy backend so /api/admin/gis/overview is available.',
            );
          }
          throw new Error(`Failed to refresh GIS data (${res.status})`);
        }
        const nextData = await res.json();
        setData(nextData);
      } catch (err: any) {
        setError(err?.message ?? 'Could not refresh GIS map');
      } finally {
        setLoading(false);
      }
    },
    [zone, connectivity, onlyAlerts],
  );

  const q = search.trim().toLowerCase();
  const visibleDevices = (data.devices ?? []).filter((d) => {
    if (!q) return true;
    return (
      d.meterId.toLowerCase().includes(q) ||
      (d.customerName ?? '').toLowerCase().includes(q) ||
      (d.zone ?? '').toLowerCase().includes(q)
    );
  });

  const handleSelect = useCallback((item: SelectedGisFeature) => {
    setSelected(item);
  }, []);

  async function handleAutoRouteAlongRoads() {
    setRoutingBusy(true);
    setError('');
    setRoutingMsg('');
    try {
      const autoRes = await adminProxyFetch('/api/admin/distribution/pipelines/auto-route', {
        method: 'POST',
        body: JSON.stringify({
          ...(zone !== 'all' ? { zone } : {}),
          replaceAll: true,
        }),
      });
      if (!autoRes.ok) {
        const errData = await autoRes.json().catch(() => ({}));
        throw new Error(errData?.message || `Auto-route failed (${autoRes.status})`);
      }
      const autoJson = await autoRes.json();

      if (autoJson?.synced) {
        setRoutingMsg(
          `Connected all plotted devices along OSM roads (${autoJson.mainCount} road mains, ${autoJson.lateralCount} house service laterals).`,
        );
        await refreshMap();
        return;
      }

      if (autoJson?.needsBrowserOsrm && Array.isArray(autoJson.nodes) && autoJson.nodes.length > 0) {
        const segments = await buildBrowserOsrmNetwork(autoJson.nodes as BrowserNetworkNode[]);
        const syncRes = await adminProxyFetch('/api/admin/distribution/pipelines/sync-network', {
          method: 'POST',
          body: JSON.stringify({ segments, replaceAll: true }),
        });
        if (!syncRes.ok) {
          const errData = await syncRes.json().catch(() => ({}));
          throw new Error(errData?.message || 'Failed to save road-routed network');
        }
        const syncJson = await syncRes.json();
        setRoutingMsg(
          `Routed & saved ${syncJson.mainCount} road mains and ${syncJson.lateralCount} off-road house service connections.`,
        );
        await refreshMap();
        return;
      }

      setRoutingMsg(autoJson?.message || 'No plotted devices available to route.');
    } catch (err: any) {
      setError(err?.message ?? 'Could not auto-route pipelines along roads');
    } finally {
      setRoutingBusy(false);
    }
  }

  async function handleTogglePipelineStatus(pipe: GisPipelineFeature, nextStatus: 'operational' | 'isolated' | 'leaking') {
    setLoading(true);
    setError('');
    try {
      const res = await adminProxyFetch(`/api/admin/distribution/pipelines/${pipe.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) throw new Error('Could not update pipeline status');
      setSelected({ kind: 'pipeline', data: { ...pipe, status: nextStatus } });
      await refreshMap();
    } catch (err: any) {
      setError(err?.message ?? 'Failed to update pipeline status');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="section-container">
      <div className="section-header-row" style={{ marginBottom: 16 }}>
        <div>
          <h2 className="section-main-title">Utility GIS Map</h2>
          <p className="text-muted-sm">
            Real-time spatial overview of smart water meters, road-following distribution mains, off-road service laterals, alerts, and field crews.
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-outline-gray"
            disabled={routingBusy || loading}
            onClick={handleAutoRouteAlongRoads}
            title="Snaps every meter to the nearest street, builds road-following mains, and adds short off-road house service connections"
          >
            {routingBusy ? 'Routing on Roads...' : 'Connect All Devices (On Roads)'}
          </button>
          <button
            type="button"
            className="btn-primary-blue"
            disabled={loading || routingBusy}
            onClick={() => refreshMap()}
          >
            {loading ? 'Refreshing...' : 'Refresh Map'}
          </button>
        </div>
      </div>

      {error && <div className="form-error-alert">{error}</div>}
      {routingMsg && <div className="form-success-alert">{routingMsg}</div>}

      {/* Stat Strip */}
      <div className="stats-strip" style={{ marginBottom: 16 }}>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{data.stats.plottedDevices} / {data.stats.totalDevices}</span>
          <span className="stat-chip-label">Plotted Meters</span>
        </div>
        <div className="stat-chip stat-chip-green">
          <span className="stat-chip-val">{data.stats.onlineCount}</span>
          <span className="stat-chip-label">Online Nodes</span>
        </div>
        <div className="stat-chip stat-chip-amber">
          <span className="stat-chip-val">{data.stats.warningCount + data.stats.offlineCount}</span>
          <span className="stat-chip-label">Warning / Offline</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{data.stats.unacknowledgedAlerts}</span>
          <span className="stat-chip-label">Mapped Alerts</span>
        </div>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{data.stats.activeTechnicians}</span>
          <span className="stat-chip-label">Active Field Techs</span>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="table-toolbar-row" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
        <div className="table-toolbar-left" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="filter-select"
            value={zone}
            onChange={(e) => {
              const val = e.target.value;
              setZone(val);
              refreshMap(val, connectivity, onlyAlerts);
            }}
            aria-label="Filter by zone"
          >
            <option value="all">All Zones</option>
            {(data.zones ?? []).map((z) => (
              <option key={z} value={z}>{z}</option>
            ))}
          </select>

          <select
            className="filter-select"
            value={connectivity}
            onChange={(e) => {
              const val = e.target.value;
              setConnectivity(val);
              refreshMap(zone, val, onlyAlerts);
            }}
            aria-label="Filter by connectivity"
          >
            <option value="ALL">All Statuses</option>
            <option value="ONLINE">Online</option>
            <option value="WARNING">Warning</option>
            <option value="OFFLINE">Offline</option>
          </select>

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.84rem', padding: '0 8px' }}>
            <input
              type="checkbox"
              checked={onlyAlerts}
              onChange={(e) => {
                const checked = e.target.checked;
                setOnlyAlerts(checked);
                refreshMap(zone, connectivity, checked);
              }}
            />
            Alerted Meters Only
          </label>
        </div>

        <div className="table-toolbar-right" style={{ gap: 12, flexWrap: 'wrap' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showMeters} onChange={(e) => setShowMeters(e.target.checked)} />
            Meters
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showAlerts} onChange={(e) => setShowAlerts(e.target.checked)} />
            Alerts
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showTechnicians} onChange={(e) => setShowTechnicians(e.target.checked)} />
            Technicians
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showReservoirs} onChange={(e) => setShowReservoirs(e.target.checked)} />
            Reservoirs
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showPumps} onChange={(e) => setShowPumps(e.target.checked)} />
            Pumps
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showPipelines} onChange={(e) => setShowPipelines(e.target.checked)} />
            Pipelines
          </label>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
            <input type="checkbox" checked={showLeaks} onChange={(e) => setShowLeaks(e.target.checked)} />
            Leaks
          </label>
          <input
            type="text"
            className="search-input"
            placeholder="Search meter or customer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Main Map + Inspector Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(280px, 1fr)', gap: 16, alignItems: 'start' }}>
        <div className="detail-card" style={{ padding: 14 }}>
          <LeafletGisMap
            center={data.center}
            devices={visibleDevices}
            alerts={data.alerts ?? []}
            technicians={data.technicians ?? []}
            reservoirs={data.reservoirs ?? []}
            pumps={data.pumps ?? []}
            pipelines={data.pipelines ?? []}
            leaks={data.leaks ?? []}
            showMeters={showMeters}
            showAlerts={showAlerts}
            showTechnicians={showTechnicians}
            showReservoirs={showReservoirs}
            showPumps={showPumps}
            showPipelines={showPipelines}
            showLeaks={showLeaks}
            onSelect={handleSelect}
          />
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginTop: 10, fontSize: '0.78rem', color: '#475569' }}>
            <span><span style={{ color: '#16a34a' }}>●</span> Online Meter</span>
            <span><span style={{ color: '#d97706' }}>●</span> Warning Meter</span>
            <span><span style={{ color: '#dc2626' }}>●</span> Offline / Alert / Leak</span>
            <span><span style={{ color: '#2563eb' }}>●</span> Technician</span>
            <span><span style={{ color: '#0891b2' }}>●</span> Reservoir</span>
            <span><span style={{ color: '#0284c7' }}>━━</span> Water Main (On Road)</span>
            <span><span style={{ color: '#06b6d4' }}>- -</span> Service Lateral (Off Road → Meter)</span>
            <span><span style={{ color: '#0369a1' }}>◎</span> Road Tap Junction</span>
          </div>
        </div>

        {/* Inspector Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="detail-card">
            <h3 className="detail-card-subtitle">Selected Asset</h3>
            {!selected && (
              <p className="text-muted-sm">
                Click any meter, alert, technician, reservoir, pump, pipeline, or leak on the map to inspect details.
              </p>
            )}
            {selected?.kind === 'device' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: '1rem' }}>{selected.data.meterId}</strong>
                  <span className={`status-badge ${selected.data.connectivity === 'ONLINE' ? 'status-ok' : selected.data.connectivity === 'OFFLINE' ? 'status-danger' : 'status-warn'}`}>
                    {selected.data.connectivity}
                  </span>
                </div>
                <div>Customer: <b>{selected.data.customerName ?? 'Unassigned'}</b></div>
                <div>Zone: {selected.data.zone} &middot; Valve: <b>{selected.data.valveState}</b></div>
                <div>Coords: <code>{selected.data.latitude.toFixed(5)}, {selected.data.longitude.toFixed(5)}</code></div>
                <div>
                  Flow: <b>{selected.data.latestReading ? `${selected.data.latestReading.flowRateLpm} L/min` : '—'}</b> &middot;{' '}
                  Turbidity: <b>{selected.data.latestReading ? `${selected.data.latestReading.turbidityNtu} NTU` : '—'}</b>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                  <Link href={`/devices/${selected.data.id}`} className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem' }}>
                    Open Device
                  </Link>
                  {selected.data.customerId && (
                    <Link href={`/customers/${selected.data.customerId}`} className="back-link" style={{ fontSize: '0.8rem' }}>
                      Customer Profile
                    </Link>
                  )}
                </div>
              </div>
            )}
            {selected?.kind === 'alert' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <span className={`status-badge ${selected.data.severity === 'critical' ? 'status-danger' : 'status-warn'}`}>
                  {selected.data.severity.toUpperCase()} &middot; {selected.data.type}
                </span>
                <div>{selected.data.message}</div>
                <div className="text-muted-sm">
                  Meter {selected.data.meterId} ({selected.data.customerName ?? 'Unassigned'})
                </div>
                <Link href="/alerts" className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem', alignSelf: 'flex-start' }}>
                  Manage in Alerts
                </Link>
              </div>
            )}
            {selected?.kind === 'technician' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <strong>{selected.data.name}</strong>
                <div>Target Meter: <b>{selected.data.targetMeterId}</b></div>
                <div>Ticket: {selected.data.ticketType} ({selected.data.ticketStatus})</div>
                {selected.data.phone && <div className="text-muted-sm">{selected.data.phone}</div>}
                <Link href={`/support-tickets/${selected.data.activeTicketId}`} className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem', alignSelf: 'flex-start' }}>
                  Open Ticket
                </Link>
              </div>
            )}
            {selected?.kind === 'reservoir' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <strong>{selected.data.name}</strong>
                <div>Status: <b>{selected.data.status}</b> · {selected.data.percentFull}% full</div>
                <div className="text-muted-sm">{selected.data.operationalZone ?? 'No zone'}</div>
                <Link href="/distribution" className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem', alignSelf: 'flex-start' }}>
                  Manage Distribution
                </Link>
              </div>
            )}
            {selected?.kind === 'pump' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <strong>{selected.data.name}</strong>
                <div>{selected.data.pumpType} · <b>{selected.data.status}</b></div>
                {selected.data.ratedFlowLpm != null && <div>Rated: {selected.data.ratedFlowLpm} L/min</div>}
                <Link href="/distribution" className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem', alignSelf: 'flex-start' }}>
                  Manage Distribution
                </Link>
              </div>
            )}
            {selected?.kind === 'pipeline' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <strong>{selected.data.code}</strong>
                <div>{selected.data.name}</div>
                <div className="text-muted-sm">
                  {selected.data.pipelineTier === 'service_lateral'
                    ? 'Service Lateral (Off-Road House Connection)'
                    : selected.data.pipelineTier === 'secondary'
                      ? 'Street Feeder Main'
                      : 'Distribution Main (On Road)'}
                </div>
                <div>
                  Status: <b>{selected.data.status}</b>
                  {selected.data.diameterMm != null ? ` · Ø ${selected.data.diameterMm} mm` : ''}
                  {selected.data.lengthMeters != null ? ` · ${Math.round(selected.data.lengthMeters)} m` : ''}
                </div>
                {selected.data.connectedMeterId && (
                  <div>Connected Meter: <b>{selected.data.connectedMeterId}</b></div>
                )}
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                  <button
                    type="button"
                    className="btn-outline-gray"
                    style={{ fontSize: '0.76rem', padding: '4px 10px' }}
                    disabled={loading}
                    onClick={() =>
                      handleTogglePipelineStatus(
                        selected.data,
                        selected.data.status === 'isolated' ? 'operational' : 'isolated',
                      )
                    }
                  >
                    {selected.data.status === 'isolated' ? 'Restore Flow' : 'Isolate Valve'}
                  </button>
                  <Link href="/distribution" className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem' }}>
                    Distribution
                  </Link>
                </div>
              </div>
            )}
            {selected?.kind === 'leak' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: '0.86rem' }}>
                <span className={`status-badge ${selected.data.severity === 'critical' || selected.data.severity === 'high' ? 'status-danger' : 'status-warn'}`}>
                  {selected.data.severity.toUpperCase()} · {selected.data.status}
                </span>
                <div>{selected.data.description ?? 'Physical leak report'}</div>
                {selected.data.estimatedLossLitersPerHour != null && (
                  <div>~{selected.data.estimatedLossLitersPerHour} L/h estimated loss</div>
                )}
                <Link href="/distribution" className="btn-primary-blue" style={{ textDecoration: 'none', fontSize: '0.8rem', alignSelf: 'flex-start' }}>
                  Open Leak Queue
                </Link>
              </div>
            )}
          </div>

          <div className="detail-card">
            <h3 className="detail-card-subtitle">
              Unplotted Meters ({data.unplotted?.length ?? 0})
            </h3>
            {(!data.unplotted || data.unplotted.length === 0) ? (
              <p className="text-muted-sm">All registered meters have GPS coordinates.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                {data.unplotted.slice(0, 12).map((u) => (
                  <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.82rem', paddingBottom: 4, borderBottom: '1px solid #f1f5f9' }}>
                    <Link href={`/devices/${u.id}`} className="link-mono">{u.meterId}</Link>
                    <span className="text-muted-sm">{u.zone} &middot; {u.customerName ?? 'Unassigned'}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
