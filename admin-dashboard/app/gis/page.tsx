import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import { getGisOverview } from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { GisClient } from './gis-client';

const EMPTY_GIS = {
  center: { latitude: 9.0192, longitude: 38.7525 },
  zones: [],
  stats: {
    totalDevices: 0,
    plottedDevices: 0,
    unplottedDevices: 0,
    onlineCount: 0,
    warningCount: 0,
    offlineCount: 0,
    unacknowledgedAlerts: 0,
    activeTechnicians: 0,
  },
  devices: [],
  unplotted: [],
  alerts: [],
  technicians: [],
  sources: [],
  reservoirs: [],
  pumps: [],
  pipelines: [],
  leaks: [],
};

export default async function GisPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const data = await getGisOverview(token);
    return (
      <AdminShell currentPath="/gis" title="GIS Map">
        <GisClient initialData={data} />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED') redirect('/login');
    const message = String(e?.message ?? 'Failed to load GIS data');
    const hint = /404|API error 404/i.test(message)
      ? 'The live backend does not yet expose /api/admin/gis/overview. Redeploy the backend API, then refresh this page.'
      : message;
    return (
      <AdminShell currentPath="/gis" title="GIS Map">
        <GisClient initialData={EMPTY_GIS} initialError={hint} />
      </AdminShell>
    );
  }
}
