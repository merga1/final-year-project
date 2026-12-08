import { redirect } from 'next/navigation';
import { AdminShell } from '../../components/admin-shell';
import { getAlerts, getDevices, getTechnicians, getCustomers, getSupportTickets } from '../../lib/admin-api';
import { getServerToken } from '../../lib/auth';
import { AlertsClient } from './alerts-client';

export default async function AlertsPage() {
  const token = await getServerToken();
  if (!token) redirect('/login');

  try {
    const [alerts, devices, technicians, customers, tickets] = await Promise.all([
      getAlerts(token),
      getDevices(token).catch(() => []),
      getTechnicians(token).catch(() => []),
      getCustomers(token).catch(() => []),
      getSupportTickets(token).catch(() => []),
    ]);

    const deviceMap = new Map<string, any>();
    for (const d of devices || []) {
      if (d.meterId) deviceMap.set(d.meterId, d);
      if (d.id) deviceMap.set(d.id, d);
    }
    const customerMap = new Map((customers || []).map((c: any) => [c.id, c]));
    const ticketById = new Map((tickets || []).map((t: any) => [t.id, t]));

    const enriched = (alerts || []).map((a: any) => {
      const dev = deviceMap.get(a.meterId) ?? deviceMap.get(a.deviceId);
      const effectiveCustomerId = a.customerId ?? dev?.customerId ?? null;
      const cust = effectiveCustomerId ? customerMap.get(effectiveCustomerId) : null;

      // Prefer the persisted escalatedTicketId, then fall back to an active ticket on the same meter.
      const escalatedTicket = a.escalatedTicketId ? ticketById.get(a.escalatedTicketId) : null;
      const matchingTicket =
        escalatedTicket && (escalatedTicket.status ?? '').toLowerCase() !== 'cancelled'
          ? escalatedTicket
          : (tickets || []).find((t: any) => {
              const status = (t.status ?? '').toLowerCase();
              if (['resolved', 'closed', 'cancelled'].includes(status)) return false;
              const matchesMeter = Boolean(
                (a.meterId && t.deviceId === a.meterId) || (a.deviceId && t.deviceId === a.deviceId),
              );
              const matchesCust = Boolean(effectiveCustomerId && t.customerId === effectiveCustomerId);
              return matchesMeter || matchesCust;
            });

      return {
        ...a,
        zone: dev?.zone || a.zone || null,
        customerId: effectiveCustomerId,
        customerName: cust?.name || a.customerName || null,
        hasDevice: Boolean(dev),
        isDistributionLeak: a.category === 'distribution_leak',
        linkedTicket: matchingTicket ? {
          id: matchingTicket.id,
          status: matchingTicket.status,
          technicianName: matchingTicket.technicianName,
        } : null,
      };
    });

    return (
      <AdminShell currentPath="/alerts" title="Alerts">
        <AlertsClient
          alerts={enriched}
          technicians={technicians || []}
          customers={customers || []}
        />
      </AdminShell>
    );
  } catch (e: any) {
    if (e.message === 'UNAUTHORIZED' || e.message?.includes('401')) redirect('/login');
    return (
      <AdminShell currentPath="/alerts" title="Alerts">
        <AlertsClient
          alerts={[]}
          technicians={[]}
          customers={[]}
        />
      </AdminShell>
    );
  }
}
