import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import { getExecutiveKpis } from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { ReportsClient } from './reports-client';

export default async function ReportsPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const kpis = await getExecutiveKpis(token);
    return (
      <AdminShell currentPath="/reports" title="Reports">
        <ReportsClient kpis={kpis} />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED' || e.message?.includes('401')) redirect('/login');
    return (
      <AdminShell currentPath="/reports" title="Reports">
        <ReportsClient kpis={null} />
      </AdminShell>
    );
  }
}
