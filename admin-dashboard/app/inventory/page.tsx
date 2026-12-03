import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import {
  getInventoryItems,
  getInventoryOverview,
  getInventoryTransactions,
} from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { InventoryClient } from './inventory-client';

export default async function InventoryPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const [overview, items, transactions] = await Promise.all([
      getInventoryOverview(token),
      getInventoryItems(token),
      getInventoryTransactions(token),
    ]);

    return (
      <AdminShell currentPath="/inventory" title="Inventory">
        <InventoryClient
          overview={overview}
          items={items ?? []}
          transactions={transactions ?? []}
        />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED' || e.message?.includes('401')) redirect('/login');
    return (
      <AdminShell currentPath="/inventory" title="Inventory">
        <InventoryClient overview={null} items={[]} transactions={[]} />
      </AdminShell>
    );
  }
}
