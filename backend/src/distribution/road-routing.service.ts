import { Injectable, Logger } from '@nestjs/common';
import type { PipelineTier } from './distribution-pipeline.entity';

export type LatLng = [number, number];

export interface PlottedNodeInput {
  kind: 'device' | 'reservoir' | 'pump';
  id: string;
  label: string;
  zone: string | null;
  latitude: number;
  longitude: number;
}

export interface RoutedPipelineSegment {
  code: string;
  name: string;
  pipelineTier: PipelineTier;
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

export type OsrmFetchFn = (url: string) => Promise<{ ok: boolean; json(): Promise<any> }>;

const DEFAULT_OSRM_BASE = (
  process.env.OSRM_BASE_URL || 'https://router.project-osrm.org'
).replace(/\/$/, '');

export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b[0] - a[0]);
  const dLng = toRad(b[1] - a[1]);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function polylineLengthMeters(coords: LatLng[]): number {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) {
    sum += haversineMeters(coords[i - 1], coords[i]);
  }
  return Math.round(sum);
}

/**
 * Prim's Minimum Spanning Tree over road-snapped anchor points so municipal trunk lines
 * connect every street junction without redundant diagonal loops across buildings.
 */
export function buildMinimumSpanningEdges(anchors: LatLng[]): Array<[number, number]> {
  const n = anchors.length;
  if (n < 2) return [];
  const inTree = new Array<boolean>(n).fill(false);
  const minDist = new Array<number>(n).fill(Infinity);
  const parent = new Array<number>(n).fill(-1);
  minDist[0] = 0;

  const edges: Array<[number, number]> = [];
  for (let step = 0; step < n; step++) {
    let u = -1;
    let best = Infinity;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && minDist[i] < best) {
        best = minDist[i];
        u = i;
      }
    }
    if (u === -1) break;
    inTree[u] = true;
    if (parent[u] !== -1) {
      edges.push([parent[u], u]);
    }
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const d = haversineMeters(anchors[u], anchors[v]);
      if (d < minDist[v]) {
        minDist[v] = d;
        parent[v] = u;
      }
    }
  }
  return edges;
}

@Injectable()
export class RoadRoutingService {
  private readonly logger = new Logger(RoadRoutingService.name);
  private customFetch: OsrmFetchFn | null = null;

  /** Allows unit tests to inject deterministic OSRM responses without network access. */
  setFetchFn(fn: OsrmFetchFn | null) {
    this.customFetch = fn;
  }

  private async httpGetJson(url: string): Promise<any | null> {
    try {
      const fn = this.customFetch ?? ((u: string) => fetch(u, { signal: AbortSignal.timeout(7000) }));
      const res = await fn(url);
      if (!res?.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  /** Snaps a house/meter or tank coordinate to the nearest drivable road centerline using OSRM. */
  async snapToNearestRoad(
    point: LatLng,
    osrmBase = DEFAULT_OSRM_BASE,
  ): Promise<{ roadPoint: LatLng; streetName: string | null; snapped: boolean }> {
    const base = osrmBase.replace(/\/$/, '');
    const url = `${base}/nearest/v1/driving/${point[1]},${point[0]}?number=1`;
    const data = await this.httpGetJson(url);
    const wp = data?.waypoints?.[0];
    if (data?.code === 'Ok' && Array.isArray(wp?.location) && wp.location.length >= 2) {
      const roadPoint: LatLng = [Number(wp.location[1]), Number(wp.location[0])];
      return {
        roadPoint,
        streetName: wp.name ? String(wp.name) : null,
        snapped: true,
      };
    }
    return { roadPoint: point, streetName: null, snapped: false };
  }

  /** Routes a water main along real OSM streets between two road-snapped junctions. */
  async routeAlongRoad(
    from: LatLng,
    to: LatLng,
    osrmBase = DEFAULT_OSRM_BASE,
  ): Promise<{ path: LatLng[]; distanceMeters: number; routedOnRoad: boolean }> {
    const base = osrmBase.replace(/\/$/, '');
    const url = `${base}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson`;
    const data = await this.httpGetJson(url);
    const route = data?.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (data?.code === 'Ok' && Array.isArray(coords) && coords.length >= 2) {
      const path: LatLng[] = coords.map((c: [number, number]) => [Number(c[1]), Number(c[0])]);
      const distanceMeters = Math.max(
        1,
        Math.round(Number(route.distance) || polylineLengthMeters(path)),
      );
      return { path, distanceMeters, routedOnRoad: true };
    }
    return {
      path: [from, to],
      distanceMeters: polylineLengthMeters([from, to]),
      routedOnRoad: false,
    };
  }

  /**
   * Builds a two-tier municipal water pipe topology:
   * 1. Road-following Distribution Mains (`main`) connecting all street junctions via MST + OSRM streets.
   * 2. Short Off-Road Service Laterals (`service_lateral`) leaving the road ONLY to reach each meter.
   */
  async buildRoadAlignedNetwork(params: {
    nodes: PlottedNodeInput[];
    osrmBaseUrl?: string;
    requireRealRoads?: boolean;
  }): Promise<{
    segments: RoutedPipelineSegment[];
    routedOnRoadCount: number;
    osrmReachable: boolean;
  }> {
    const { nodes, osrmBaseUrl = DEFAULT_OSRM_BASE, requireRealRoads = true } = params;
    if (nodes.length === 0) {
      return { segments: [], routedOnRoadCount: 0, osrmReachable: true };
    }

    // Order reservoirs & pumps first so trunk MST radiates out from supply sources cleanly.
    const ordered = [...nodes].sort((a, b) => {
      const rank = (k: PlottedNodeInput['kind']) =>
        k === 'reservoir' ? 0 : k === 'pump' ? 1 : 2;
      return rank(a.kind) - rank(b.kind);
    });

    const snapped = await Promise.all(
      ordered.map(async (node) => {
        const res = await this.snapToNearestRoad([node.latitude, node.longitude], osrmBaseUrl);
        return { node, ...res };
      }),
    );

    const anySnapped = snapped.some((s) => s.snapped);
    if (requireRealRoads && !anySnapped) {
      this.logger.warn('OSRM road snapping unreachable from backend server.');
      return { segments: [], routedOnRoadCount: 0, osrmReachable: false };
    }

    const anchors = snapped.map((s) => s.roadPoint);
    const mstEdges = buildMinimumSpanningEdges(anchors);
    const segments: RoutedPipelineSegment[] = [];
    let routedOnRoadCount = 0;

    // 1. Create road-following trunk mains along MST edges
    let mainIdx = 1;
    for (const [uIdx, vIdx] of mstEdges) {
      const fromItem = snapped[uIdx];
      const toItem = snapped[vIdx];
      if (haversineMeters(fromItem.roadPoint, toItem.roadPoint) < 2) {
        continue;
      }
      const routed = await this.routeAlongRoad(fromItem.roadPoint, toItem.roadPoint, osrmBaseUrl);
      if (requireRealRoads && !routed.routedOnRoad) {
        return { segments: [], routedOnRoadCount: 0, osrmReachable: false };
      }
      if (routed.routedOnRoad) routedOnRoadCount++;

      const streetNote = [fromItem.streetName, toItem.streetName].filter(Boolean).join(' -> ');
      const isFeederFromTank = fromItem.node.kind === 'reservoir' || toItem.node.kind === 'reservoir';

      segments.push({
        code: `AUTO-MAIN-${String(mainIdx++).padStart(3, '0')}`,
        name: streetNote
          ? `Road Main (${streetNote})`
          : `Road Main: ${fromItem.node.label} – ${toItem.node.label}`,
        pipelineTier: isFeederFromTank ? 'main' : 'secondary',
        operationalZone: fromItem.node.zone ?? toItem.node.zone ?? 'Zone A',
        material: isFeederFromTank ? 'DI' : 'HDPE',
        diameterMm: isFeederFromTank ? 300 : 160,
        lengthMeters: Math.max(1, routed.distanceMeters),
        pathCoordinates: routed.path,
        connectedMeterId: null,
        connectedDeviceId: null,
        roadAnchorPoint: null,
        routedOnRoad: routed.routedOnRoad,
        notes: streetNote ? `Road-aligned via OpenStreetMap (${streetNote})` : 'Road-aligned trunk main',
      });
    }

    // 2. Create short off-road house service laterals ONLY from road anchor to each meter
    let latIdx = 1;
    for (const item of snapped) {
      if (item.node.kind !== 'device') continue;
      const devPt: LatLng = [item.node.latitude, item.node.longitude];
      const lateralPath: LatLng[] =
        haversineMeters(item.roadPoint, devPt) >= 1
          ? [item.roadPoint, devPt]
          : [
              [item.roadPoint[0] + 0.00003, item.roadPoint[1] + 0.00003],
              devPt,
            ];
      const lateralMeters = Math.max(2, polylineLengthMeters(lateralPath));
      if (item.snapped) routedOnRoadCount++;

      segments.push({
        code: `LAT-${item.node.label.replace(/[^A-Z0-9-]/gi, '').toUpperCase().slice(0, 24)}-${latIdx++}`,
        name: `Service Connection → ${item.node.label}`,
        pipelineTier: 'service_lateral',
        operationalZone: item.node.zone ?? 'Zone A',
        material: 'HDPE',
        diameterMm: 25,
        lengthMeters: lateralMeters,
        pathCoordinates: lateralPath,
        connectedMeterId: item.node.label,
        connectedDeviceId: item.node.id,
        roadAnchorPoint: item.roadPoint,
        routedOnRoad: item.snapped,
        notes: item.streetName
          ? `Off-road tap from ${item.streetName} to meter ${item.node.label}`
          : `Service lateral from road main to meter ${item.node.label}`,
      });
    }

    return { segments, routedOnRoadCount, osrmReachable: anySnapped };
  }
}
