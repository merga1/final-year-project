import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import {
  getDistributionOverview,
  getWaterSources,
  getReservoirs,
  getPumps,
  getPipelines,
  getLeakReports,
} from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { DistributionClient } from './distribution-client';

export default async function DistributionPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const [overview, sources, reservoirs, pumps, pipelines, leaks] = await Promise.all([
      getDistributionOverview(token),
      getWaterSources(token),
      getReservoirs(token),
      getPumps(token),
      getPipelines(token),
      getLeakReports(token),
    ]);

    return (
      <AdminShell currentPath="/distribution" title="Distribution">
        <DistributionClient
          overview={overview}
          sources={sources ?? []}
          reservoirs={reservoirs ?? []}
          pumps={pumps ?? []}
          pipelines={pipelines ?? []}
          leaks={leaks ?? []}
        />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED' || e.message?.includes('401')) redirect('/login');
    return (
      <AdminShell currentPath="/distribution" title="Distribution">
        <DistributionClient
          overview={null}
          sources={[]}
          reservoirs={[]}
          pumps={[]}
          pipelines={[]}
          leaks={[]}
        />
      </AdminShell>
    );
  }
}
