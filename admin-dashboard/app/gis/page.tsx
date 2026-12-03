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
    return (
      <AdminShell currentPath="/gis" title="GIS Map">
        <GisClient initialData={EMPTY_GIS} />
      </AdminShell>
    );
  }
}
