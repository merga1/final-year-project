'use client';

import { useEffect, useRef, useState } from 'react';

export interface GisDeviceMarker {
  id: string;
  meterId: string;
  zone: string;
  customerId: string | null;
  customerName: string | null;
  customerAddress: string | null;
  connectivity: string;
  valveState: string;
  batteryPercent: number;
  isSimulated?: boolean;
  latitude: number;
  longitude: number;
  lastSeenAt?: string | null;
  openAlertsCount: number;
  activeTicketId: string | null;
  latestReading: {
    flowRateLpm: number;
    totalUsageLiters: number;
    turbidityNtu: number;
    timestamp: string;
  } | null;
}

export interface GisAlertMarker {
  id: string;
  type: string;
  severity: string;
  message: string;
  meterId: string;
  deviceId: string;
  zone: string | null;
  customerId: string | null;
  customerName: string | null;
  latitude: number;
  longitude: number;
  createdAt: string;
}

export interface GisTechnicianMarker {
  id: string;
  name: string;
  phone: string | null;
  status: string;
  zone: string | null;
  activeTicketId: string;
  ticketStatus: string;
  ticketType: string;
  targetMeterId: string;
  latitude: number;
  longitude: number;
}

export interface GisReservoirMarker {
  id: string;
  name: string;
  status: string;
  operationalZone: string | null;
  latitude: number;
  longitude: number;
  maxCapacityLiters: number;
  currentLevelLiters: number;
  percentFull: number;
}

export interface GisPumpMarker {
  id: string;
  name: string;
  pumpType: string;
  status: string;
  operationalZone: string | null;
  latitude: number;
  longitude: number;
  ratedFlowLpm: number | null;
}

export interface GisPipelineFeature {
  id: string;
  name: string;
  code: string;
  pipelineTier?: 'main' | 'secondary' | 'service_lateral';
  connectedMeterId?: string | null;
  connectedDeviceId?: string | null;
  roadAnchorPoint?: [number, number] | null;
  routedOnRoad?: boolean;
  status: string;
  operationalZone: string | null;
  material?: string | null;
  diameterMm: number | null;
  lengthMeters?: number | null;
  pathCoordinates: Array<[number, number]>;
}

export interface GisLeakMarker {
  id: string;
  pipelineId: string | null;
  status: string;
  severity: string;
  operationalZone: string | null;
  latitude: number;
  longitude: number;
  estimatedLossLitersPerHour: number | null;
  description: string | null;
  reportedAt: string;
}

export type SelectedGisFeature =
  | { kind: 'device'; data: GisDeviceMarker }
  | { kind: 'alert'; data: GisAlertMarker }
  | { kind: 'technician'; data: GisTechnicianMarker }
  | { kind: 'reservoir'; data: GisReservoirMarker }
  | { kind: 'pump'; data: GisPumpMarker }
  | { kind: 'pipeline'; data: GisPipelineFeature }
  | { kind: 'leak'; data: GisLeakMarker }
  | null;

declare global {
  interface Window {
    L?: any;
  }
}

const LEAFLET_CSS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
const LEAFLET_JS = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
const DEFAULT_TILE_URL =
  process.env.NEXT_PUBLIC_OSM_TILE_URL || 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

function loadLeafletAssets(): Promise<any> {
  if (typeof window === 'undefined') return Promise.reject(new Error('SSR'));
  if (window.L) return Promise.resolve(window.L);

  if (!document.querySelector('link[data-aquasense-leaflet="true"]')) {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = LEAFLET_CSS;
    link.setAttribute('data-aquasense-leaflet', 'true');
    document.head.appendChild(link);
  }

  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-aquasense-leaflet="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.L));
      existing.addEventListener('error', () => reject(new Error('Failed to load Leaflet')));
      return;
    }
    const script = document.createElement('script');
    script.src = LEAFLET_JS;
    script.async = true;
    script.setAttribute('data-aquasense-leaflet', 'true');
    script.onload = () => (window.L ? resolve(window.L) : reject(new Error('Leaflet unavailable')));
    script.onerror = () => reject(new Error('Failed to load Leaflet'));
    document.body.appendChild(script);
  });
}

function connectivityColor(c: string): string {
  switch ((c ?? '').toUpperCase()) {
    case 'ONLINE':
      return '#16a34a';
    case 'WARNING':
      return '#d97706';
    case 'OFFLINE':
    default:
      return '#dc2626';
  }
}

export function LeafletGisMap({
  center,
  devices,
  alerts,
  technicians,
  reservoirs = [],
  pumps = [],
  pipelines = [],
  leaks = [],
  showMeters,
  showAlerts,
  showTechnicians,
  showReservoirs = true,
  showPumps = true,
  showPipelines = true,
  showLeaks = true,
  onSelect,
}: {
  center: { latitude: number; longitude: number };
  devices: GisDeviceMarker[];
  alerts: GisAlertMarker[];
  technicians: GisTechnicianMarker[];
  reservoirs?: GisReservoirMarker[];
  pumps?: GisPumpMarker[];
  pipelines?: GisPipelineFeature[];
  leaks?: GisLeakMarker[];
  showMeters: boolean;
  showAlerts: boolean;
  showTechnicians: boolean;
  showReservoirs?: boolean;
  showPumps?: boolean;
  showPipelines?: boolean;
  showLeaks?: boolean;
  onSelect: (item: SelectedGisFeature) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const layerGroupRef = useRef<any>(null);
  const [fallbackMode, setFallbackMode] = useState(false);

  useEffect(() => {
    let cancelled = false;

    loadLeafletAssets()
      .then((L) => {
        if (cancelled || !containerRef.current) return;
        if (!mapRef.current) {
          mapRef.current = L.map(containerRef.current, {
            center: [center.latitude, center.longitude],
            zoom: 13,
          });
          L.tileLayer(DEFAULT_TILE_URL, {
            maxZoom: 19,
            attribution: '&copy; OpenStreetMap contributors',
          }).addTo(mapRef.current);
          layerGroupRef.current = L.layerGroup().addTo(mapRef.current);
        }

        const map = mapRef.current;
        const group = layerGroupRef.current;
        group.clearLayers();

        const bounds: Array<[number, number]> = [];

        if (showMeters) {
          for (const d of devices) {
            const color = connectivityColor(d.connectivity);
            const marker = L.circleMarker([d.latitude, d.longitude], {
              radius: d.openAlertsCount > 0 ? 10 : 8,
              color: d.openAlertsCount > 0 ? '#991b1b' : '#ffffff',
              weight: d.openAlertsCount > 0 ? 3 : 2,
              fillColor: color,
              fillOpacity: 0.92,
            });
            const flow = d.latestReading?.flowRateLpm != null ? `${d.latestReading.flowRateLpm} L/min` : '—';
            const turb = d.latestReading?.turbidityNtu != null ? `${d.latestReading.turbidityNtu} NTU` : '—';
            marker.bindPopup(
              `<div style="min-width:190px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px;margin-bottom:4px">${d.meterId} (${d.connectivity})</div>
                <div style="font-size:12px;color:#475569;margin-bottom:4px">${d.customerName ?? 'Unassigned'} &middot; ${d.zone}</div>
                <div style="font-size:12px">Valve: <b>${d.valveState}</b> &middot; Battery: <b>${Math.round(d.batteryPercent ?? 0)}%</b></div>
                <div style="font-size:12px">Flow: <b>${flow}</b> &middot; Turbidity: <b>${turb}</b></div>
              </div>`,
            );
            marker.on('click', () => onSelect({ kind: 'device', data: d }));
            marker.addTo(group);
            bounds.push([d.latitude, d.longitude]);
          }
        }

        if (showAlerts) {
          for (const a of alerts) {
            const sevColor = a.severity === 'critical' ? '#dc2626' : '#f59e0b';
            const ring = L.circleMarker([a.latitude + 0.00018, a.longitude + 0.00018], {
              radius: 13,
              color: sevColor,
              weight: 2.5,
              dashArray: '4 3',
              fillColor: sevColor,
              fillOpacity: 0.25,
            });
            ring.bindPopup(
              `<div style="min-width:190px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;color:${sevColor};font-size:12px;text-transform:uppercase">${a.severity} &middot; ${a.type}</div>
                <div style="font-size:12px;margin-top:3px">${a.message}</div>
                <div style="font-size:11px;color:#64748b;margin-top:3px">Meter: ${a.meterId}</div>
              </div>`,
            );
            ring.on('click', () => onSelect({ kind: 'alert', data: a }));
            ring.addTo(group);
            bounds.push([a.latitude, a.longitude]);
          }
        }

        if (showTechnicians) {
          for (const t of technicians) {
            const techDot = L.circleMarker([t.latitude - 0.00018, t.longitude + 0.00018], {
              radius: 7,
              color: '#1e3a8a',
              weight: 2,
              fillColor: '#2563eb',
              fillOpacity: 0.95,
            });
            techDot.bindPopup(
              `<div style="min-width:180px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px;color:#1d4ed8">Tech: ${t.name}</div>
                <div style="font-size:12px;color:#475569">Ticket: ${t.ticketType} (${t.ticketStatus})</div>
                <div style="font-size:12px">Target Meter: <b>${t.targetMeterId}</b></div>
              </div>`,
            );
            techDot.on('click', () => onSelect({ kind: 'technician', data: t }));
            techDot.addTo(group);
            bounds.push([t.latitude, t.longitude]);
          }
        }

        if (showPipelines) {
          // Draw road trunk mains underneath, then off-road house service laterals & street T-junctions on top
          const mains = pipelines.filter((p) => p.pipelineTier !== 'service_lateral');
          const laterals = pipelines.filter((p) => p.pipelineTier === 'service_lateral');

          for (const pipe of mains) {
            const latlngs = pipe.pathCoordinates.map(([lat, lng]) => [lat, lng]);
            const isMain = (pipe.pipelineTier ?? 'main') === 'main';
            const color =
              pipe.status === 'leaking' ? '#dc2626' :
              pipe.status === 'isolated' ? '#64748b' :
              pipe.status === 'maintenance' ? '#d97706' :
              isMain ? '#0284c7' : '#0ea5e9';
            const line = L.polyline(latlngs, {
              color,
              weight: isMain ? 5 : 3.5,
              opacity: 0.9,
              ...(pipe.status === 'isolated' ? { dashArray: '8 6' } : {}),
            });
            line.bindPopup(
              `<div style="min-width:195px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px">${pipe.code} · ${pipe.name}</div>
                <div style="font-size:11px;color:#0369a1;font-weight:600;margin-top:2px">${isMain ? 'Distribution Water Main (Road)' : 'Street Feeder Main'}</div>
                <div style="font-size:12px;margin-top:3px">Status: <b>${pipe.status}</b>${pipe.diameterMm != null ? ` · Ø ${pipe.diameterMm} mm` : ''}${pipe.lengthMeters != null ? ` · ${Math.round(pipe.lengthMeters)} m` : ''}</div>
              </div>`,
            );
            line.on('click', () => onSelect({ kind: 'pipeline', data: pipe }));
            line.addTo(group);
            for (const [lat, lng] of pipe.pathCoordinates) bounds.push([lat, lng]);
          }

          for (const latPipe of laterals) {
            const latlngs = latPipe.pathCoordinates.map(([lat, lng]) => [lat, lng]);
            const color =
              latPipe.status === 'leaking' ? '#dc2626' :
              latPipe.status === 'isolated' ? '#64748b' : '#06b6d4';
            const line = L.polyline(latlngs, {
              color,
              weight: 2.5,
              dashArray: '5 4',
              opacity: 0.95,
            });
            line.bindPopup(
              `<div style="min-width:195px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px">${latPipe.code}</div>
                <div style="font-size:11px;color:#0e7490;font-weight:600">Service Lateral (Off Road → Meter)</div>
                <div style="font-size:12px;margin-top:3px">Meter: <b>${latPipe.connectedMeterId ?? '—'}</b> · ${latPipe.lengthMeters != null ? `${Math.round(latPipe.lengthMeters)} m` : ''}</div>
              </div>`,
            );
            line.on('click', () => onSelect({ kind: 'pipeline', data: latPipe }));
            line.addTo(group);

            const anchor = latPipe.roadAnchorPoint ?? latPipe.pathCoordinates[0];
            if (anchor) {
              const tee = L.circleMarker([anchor[0], anchor[1]], {
                radius: 4,
                color: '#0369a1',
                weight: 2,
                fillColor: '#ffffff',
                fillOpacity: 1,
              });
              tee.bindTooltip(`Tap Junction (${latPipe.connectedMeterId ?? latPipe.code})`, { direction: 'top' });
              tee.on('click', () => onSelect({ kind: 'pipeline', data: latPipe }));
              tee.addTo(group);
            }
            for (const [lat, lng] of latPipe.pathCoordinates) bounds.push([lat, lng]);
          }
        }

        if (showReservoirs) {
          for (const r of reservoirs) {
            const fill =
              r.status === 'overflow' ? '#dc2626' :
              r.status === 'low' ? '#d97706' : '#0891b2';
            const marker = L.circleMarker([r.latitude, r.longitude], {
              radius: 11,
              color: '#155e75',
              weight: 2,
              fillColor: fill,
              fillOpacity: 0.9,
            });
            marker.bindPopup(
              `<div style="min-width:180px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px">Tank: ${r.name}</div>
                <div style="font-size:12px">${r.percentFull}% full · ${r.status}</div>
              </div>`,
            );
            marker.on('click', () => onSelect({ kind: 'reservoir', data: r }));
            marker.addTo(group);
            bounds.push([r.latitude, r.longitude]);
          }
        }

        if (showPumps) {
          for (const p of pumps) {
            const fill =
              p.status === 'fault' ? '#dc2626' :
              p.status === 'running' ? '#16a34a' :
              p.status === 'maintenance' ? '#d97706' : '#64748b';
            const marker = L.marker
              ? L.circleMarker([p.latitude, p.longitude], {
                  radius: 8,
                  color: '#334155',
                  weight: 2,
                  fillColor: fill,
                  fillOpacity: 0.95,
                })
              : null;
            if (!marker) continue;
            marker.bindPopup(
              `<div style="min-width:170px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px">Pump: ${p.name}</div>
                <div style="font-size:12px">${p.pumpType} · <b>${p.status}</b></div>
              </div>`,
            );
            marker.on('click', () => onSelect({ kind: 'pump', data: p }));
            marker.addTo(group);
            bounds.push([p.latitude, p.longitude]);
          }
        }

        if (showLeaks) {
          for (const leak of leaks) {
            const sevColor =
              leak.severity === 'critical' || leak.severity === 'high' ? '#b91c1c' : '#ea580c';
            const marker = L.circleMarker([leak.latitude, leak.longitude], {
              radius: 10,
              color: sevColor,
              weight: 3,
              fillColor: '#fecaca',
              fillOpacity: 0.85,
            });
            marker.bindPopup(
              `<div style="min-width:180px;font-family:system-ui,sans-serif">
                <div style="font-weight:700;font-size:13px;color:${sevColor}">Leak · ${leak.severity}</div>
                <div style="font-size:12px">${leak.description ?? 'Physical leak report'}</div>
                <div style="font-size:11px;color:#64748b">${leak.status}${leak.estimatedLossLitersPerHour != null ? ` · ~${leak.estimatedLossLitersPerHour} L/h` : ''}</div>
              </div>`,
            );
            marker.on('click', () => onSelect({ kind: 'leak', data: leak }));
            marker.addTo(group);
            bounds.push([leak.latitude, leak.longitude]);
          }
        }

        if (bounds.length === 1) {
          map.setView(bounds[0], 14);
        } else if (bounds.length > 1) {
          map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
        } else {
          map.setView([center.latitude, center.longitude], 12);
        }
      })
      .catch(() => {
        if (!cancelled) setFallbackMode(true);
      });

    return () => {
      cancelled = true;
    };
  }, [
    center.latitude,
    center.longitude,
    devices,
    alerts,
    technicians,
    reservoirs,
    pumps,
    pipelines,
    leaks,
    showMeters,
    showAlerts,
    showTechnicians,
    showReservoirs,
    showPumps,
    showPipelines,
    showLeaks,
    onSelect,
  ]);

  useEffect(() => {
    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  if (fallbackMode) {
    const allPts = [
      ...(showMeters ? devices.map((d) => ({ lat: d.latitude, lng: d.longitude })) : []),
      ...(showAlerts ? alerts.map((a) => ({ lat: a.latitude, lng: a.longitude })) : []),
      ...(showTechnicians ? technicians.map((t) => ({ lat: t.latitude, lng: t.longitude })) : []),
    ];
    const minLat = allPts.length ? Math.min(...allPts.map((p) => p.lat)) - 0.005 : center.latitude - 0.02;
    const maxLat = allPts.length ? Math.max(...allPts.map((p) => p.lat)) + 0.005 : center.latitude + 0.02;
    const minLng = allPts.length ? Math.min(...allPts.map((p) => p.lng)) - 0.005 : center.longitude - 0.02;
    const maxLng = allPts.length ? Math.max(...allPts.map((p) => p.lng)) + 0.005 : center.longitude + 0.02;
    const project = (lat: number, lng: number) => ({
      x: 40 + ((lng - minLng) / Math.max(maxLng - minLng, 0.001)) * 720,
      y: 410 - ((lat - minLat) / Math.max(maxLat - minLat, 0.001)) * 360,
    });

    return (
      <div style={{ position: 'relative', width: '100%', height: 500, background: '#f8fafc', borderRadius: 10, border: '1px solid #cbd5e1', overflow: 'hidden' }}>
        <div style={{ padding: '8px 14px', background: '#eff6ff', borderBottom: '1px solid #bfdbfe', fontSize: '0.78rem', color: '#1e40af' }}>
          Offline Spatial Canvas Mode (external OpenStreetMap tile server unreachable; rendering exact GPS coordinates)
        </div>
        <svg viewBox="0 0 800 450" style={{ width: '100%', height: 'calc(100% - 34px)' }}>
          {[100, 200, 300, 400, 500, 600, 700].map((x) => (
            <line key={x} x1={x} y1={0} x2={x} y2={450} stroke="#e2e8f0" strokeDasharray="3 3" />
          ))}
          {[90, 180, 270, 360].map((y) => (
            <line key={y} x1={0} y1={y} x2={800} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
          ))}
          {showPipelines && pipelines.map((pipe) => {
            const ptsStr = pipe.pathCoordinates
              .map(([lat, lng]) => {
                const pt = project(lat, lng);
                return `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`;
              })
              .join(' ');
            const isLat = pipe.pipelineTier === 'service_lateral';
            const stroke =
              pipe.status === 'leaking' ? '#dc2626' :
              pipe.status === 'isolated' ? '#64748b' :
              isLat ? '#06b6d4' : '#0284c7';
            return (
              <polyline
                key={pipe.id}
                points={ptsStr}
                fill="none"
                stroke={stroke}
                strokeWidth={isLat ? 2 : 4}
                strokeDasharray={isLat ? '5 4' : undefined}
                style={{ cursor: 'pointer' }}
                onClick={() => onSelect({ kind: 'pipeline', data: pipe })}
              />
            );
          })}
          {showMeters && devices.map((d) => {
            const pt = project(d.latitude, d.longitude);
            return (
              <g key={d.id} style={{ cursor: 'pointer' }} onClick={() => onSelect({ kind: 'device', data: d })}>
                <circle cx={pt.x} cy={pt.y} r={9} fill={connectivityColor(d.connectivity)} stroke="#fff" strokeWidth={2} />
                <text x={pt.x + 12} y={pt.y + 4} fontSize={11} fill="#1e293b" fontWeight="600">{d.meterId}</text>
              </g>
            );
          })}
          {showAlerts && alerts.map((a) => {
            const pt = project(a.latitude, a.longitude);
            return (
              <circle
                key={a.id}
                cx={pt.x}
                cy={pt.y}
                r={15}
                fill="none"
                stroke={a.severity === 'critical' ? '#dc2626' : '#f59e0b'}
                strokeWidth={2.5}
                strokeDasharray="4 2"
                style={{ cursor: 'pointer' }}
                onClick={() => onSelect({ kind: 'alert', data: a })}
              />
            );
          })}
          {showTechnicians && technicians.map((t) => {
            const pt = project(t.latitude, t.longitude);
            return (
              <rect
                key={t.id}
                x={pt.x - 6}
                y={pt.y - 18}
                width={12}
                height={12}
                rx={3}
                fill="#2563eb"
                stroke="#fff"
                strokeWidth={1.5}
                style={{ cursor: 'pointer' }}
                onClick={() => onSelect({ kind: 'technician', data: t })}
              />
            );
          })}
        </svg>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: 500,
        borderRadius: 10,
        border: '1px solid #cbd5e1',
        overflow: 'hidden',
        zIndex: 1,
      }}
    />
  );
}
