export type LatLng = [number, number];

export interface BrowserNetworkNode {
  kind: 'device' | 'reservoir' | 'pump';
  id: string;
  label: string;
  zone: string | null;
  latitude: number;
  longitude: number;
}

export interface BrowserRoutedSegment {
  code: string;
  name: string;
  pipelineTier: 'main' | 'secondary' | 'service_lateral';
  operationalZone: string | null;
  material: string;
  diameterMm: number;
  lengthMeters: number;
  pathCoordinates: LatLng[];
  connectedMeterId: string | null;
  connectedDeviceId: string | null;
  roadAnchorPoint: LatLng | null;
  routedOnRoad: boolean;
  notes: string | null;
}

const OSRM_BASE = (
  process.env.NEXT_PUBLIC_OSRM_URL || 'https://router.project-osrm.org'
).replace(/\/$/, '');

function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function polylineMeters(pts: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += haversineMeters(pts[i - 1], pts[i]);
  return Math.round(total);
}

function buildMstEdges(anchors: LatLng[]): Array<[number, number]> {
  const n = anchors.length;
  if (n < 2) return [];
  const used = new Array<boolean>(n).fill(false);
  const dist = new Array<number>(n).fill(Infinity);
  const parent = new Array<number>(n).fill(-1);
  dist[0] = 0;
  const edges: Array<[number, number]> = [];

  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!used[i] && dist[i] < best) {
        best = dist[i];
        u = i;
      }
    }
    if (u === -1) break;
    used[u] = true;
    if (parent[u] !== -1) edges.push([parent[u], u]);
    for (let v = 0; v < n; v++) {
      if (used[v]) continue;
      const d = haversineMeters(anchors[u], anchors[v]);
      if (d < dist[v]) {
        dist[v] = d;
        parent[v] = u;
      }
    }
  }
  return edges;
}

export async function snapPointToRoadBrowser(
  pt: LatLng,
): Promise<{ roadPoint: LatLng; streetName: string | null; snapped: boolean }> {
  try {
    const res = await fetch(`${OSRM_BASE}/nearest/v1/driving/${pt[1]},${pt[0]}?number=1`);
    if (!res.ok) return { roadPoint: pt, streetName: null, snapped: false };
    const data = await res.json();
    const wp = data?.waypoints?.[0];
    if (data?.code === 'Ok' && Array.isArray(wp?.location) && wp.location.length >= 2) {
      return {
        roadPoint: [Number(wp.location[1]), Number(wp.location[0])],
        streetName: wp.name ? String(wp.name) : null,
        snapped: true,
      };
    }
  } catch {
    // Fall through
  }
  return { roadPoint: pt, streetName: null, snapped: false };
}

export async function routeAlongRoadBrowser(
  from: LatLng,
  to: LatLng,
): Promise<{ path: LatLng[]; distanceMeters: number; routedOnRoad: boolean }> {
  try {
    const res = await fetch(
      `${OSRM_BASE}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`,
    );
    if (!res.ok) {
      return { path: [from, to], distanceMeters: polylineMeters([from, to]), routedOnRoad: false };
    }
    const data = await res.json();
    const route = data?.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (data?.code === 'Ok' && Array.isArray(coords) && coords.length >= 2) {
      const path: LatLng[] = coords.map((c: [number, number]) => [Number(c[1]), Number(c[0])]);
      return {
        path,
        distanceMeters: Math.max(1, Math.round(Number(route.distance) || polylineMeters(path))),
        routedOnRoad: true,
      };
    }
  } catch {
    // Fall through
  }
  return { path: [from, to], distanceMeters: polylineMeters([from, to]), routedOnRoad: false };
}

/**
 * Computes OpenStreetMap road-aligned distribution trunk mains + short off-road house
 * service laterals directly from the user's browser via OSRM.
 */
export async function buildBrowserOsrmNetwork(
  nodes: BrowserNetworkNode[],
): Promise<BrowserRoutedSegment[]> {
  if (!nodes.length) return [];
  const ordered = [...nodes].sort((a, b) => {
    const rank = (k: BrowserNetworkNode['kind']) => (k === 'reservoir' ? 0 : k === 'pump' ? 1 : 2);
    return rank(a.kind) - rank(b.kind);
  });

  const snapped = await Promise.all(
    ordered.map(async (node) => ({
      node,
      ...(await snapPointToRoadBrowser([node.latitude, node.longitude])),
    })),
  );

  if (!snapped.some((s) => s.snapped)) {
    throw new Error('Could not reach OpenStreetMap road router (OSRM) from browser.');
  }

  const edges = buildMstEdges(snapped.map((s) => s.roadPoint));
  const segments: BrowserRoutedSegment[] = [];

  let mainIdx = 1;
  for (const [u, v] of edges) {
    const a = snapped[u];
    const b = snapped[v];
    if (haversineMeters(a.roadPoint, b.roadPoint) < 2) continue;

    const routed = await routeAlongRoadBrowser(a.roadPoint, b.roadPoint);
    const streetNote = [a.streetName, b.streetName].filter(Boolean).join(' -> ');
    const isFeeder = a.node.kind === 'reservoir' || b.node.kind === 'reservoir';

    segments.push({
      code: `AUTO-MAIN-${String(mainIdx++).padStart(3, '0')}`,
      name: streetNote ? `Road Main (${streetNote})` : `Road Main: ${a.node.label} – ${b.node.label}`,
      pipelineTier: isFeeder ? 'main' : 'secondary',
      operationalZone: a.node.zone ?? b.node.zone ?? 'Zone A',
      material: isFeeder ? 'DI' : 'HDPE',
      diameterMm: isFeeder ? 300 : 160,
      lengthMeters: Math.max(1, routed.distanceMeters),
      pathCoordinates: routed.path,
      connectedMeterId: null,
      connectedDeviceId: null,
      roadAnchorPoint: null,
      routedOnRoad: routed.routedOnRoad,
      notes: streetNote ? `OSM street route (${streetNote})` : 'OSM road-aligned distribution main',
    });
  }

  let latIdx = 1;
  for (const item of snapped) {
    if (item.node.kind !== 'device') continue;
    const devPt: LatLng = [item.node.latitude, item.node.longitude];
    const path: LatLng[] =
      haversineMeters(item.roadPoint, devPt) >= 1
        ? [item.roadPoint, devPt]
        : [[item.roadPoint[0] + 0.00003, item.roadPoint[1] + 0.00003], devPt];

    segments.push({
      code: `LAT-${item.node.label.replace(/[^A-Z0-9-]/gi, '').toUpperCase().slice(0, 24)}-${latIdx++}`,
      name: `Service Connection → ${item.node.label}`,
      pipelineTier: 'service_lateral',
      operationalZone: item.node.zone ?? 'Zone A',
      material: 'HDPE',
      diameterMm: 25,
      lengthMeters: Math.max(2, polylineMeters(path)),
      pathCoordinates: path,
      connectedMeterId: item.node.label,
      connectedDeviceId: item.node.id,
      roadAnchorPoint: item.roadPoint,
      routedOnRoad: item.snapped,
      notes: item.streetName
        ? `Off-road tap from ${item.streetName} to ${item.node.label}`
        : `Service lateral from road main to ${item.node.label}`,
    });
  }

  return segments;
}
