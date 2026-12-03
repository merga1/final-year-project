import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import { getNrwHotspots, getNrwReports, getNrwTrends } from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { NrwClient } from './nrw-client';

export default async function NrwPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const [reports, trends, hotspots] = await Promise.all([
      getNrwReports(token),
      getNrwTrends(token, 'monthly'),
      getNrwHotspots(token),
    ]);

    return (
      <AdminShell currentPath="/nrw" title="NRW Analytics">
        <NrwClient
          reports={reports ?? []}
          trends={trends ?? { points: [] }}
          hotspots={hotspots ?? { hotspots: [] }}
        />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED' || e.message?.includes('401')) redirect('/login');
    return (
      <AdminShell currentPath="/nrw" title="NRW Analytics">
        <NrwClient reports={[]} trends={{ points: [] }} hotspots={{ hotspots: [] }} />
      </AdminShell>
    );
  }
}
