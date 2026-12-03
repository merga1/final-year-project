'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { adminProxyFetch } from '../../lib/client-api';

export function InventoryClient({
  overview,
  items,
  transactions,
}: {
  overview: any;
  items: any[];
  transactions: any[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    sku: '',
    name: '',
    category: 'meter',
    unit: 'ea',
    quantityOnHand: '0',
    reorderThreshold: '5',
    unitCostEtb: '',
    locationBin: '',
  });
  const [txForm, setTxForm] = useState({
    itemId: '',
    transactionType: 'restock',
    quantity: '1',
    ticketId: '',
    pumpMaintenanceId: '',
    notes: '',
  });

  async function postJson(path: string, body: any) {
    setBusy(true);
    setError('');
    try {
      const res = await adminProxyFetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message || `Request failed (${res.status})`);
      }
      router.refresh();
      return await res.json().catch(() => null);
    } catch (e: any) {
      setError(e?.message ?? 'Request failed');
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="section-container">
      <div className="section-header-row" style={{ marginBottom: 16 }}>
        <div>
          <h2 className="section-main-title">Spare Parts Inventory</h2>
          <p className="text-muted-sm">
            Track stock levels, issue parts to tickets or pump maintenance, and restock with automatic low-stock alerts.
          </p>
        </div>
      </div>

      {error && <div className="form-error-alert">{error}</div>}

      <div className="stats-strip" style={{ marginBottom: 16 }}>
        <div className="stat-chip stat-chip-blue">
          <span className="stat-chip-val">{overview?.totalSkus ?? items.length}</span>
          <span className="stat-chip-label">SKUs</span>
        </div>
        <div className="stat-chip stat-chip-red">
          <span className="stat-chip-val">{overview?.lowStockCount ?? 0}</span>
          <span className="stat-chip-label">Low Stock</span>
        </div>
        <div className="stat-chip stat-chip-green">
          <span className="stat-chip-val">
            {overview?.stockValueEtb != null ? `ETB ${Number(overview.stockValueEtb).toLocaleString()}` : '—'}
          </span>
          <span className="stat-chip-label">Stock Value</span>
        </div>
      </div>

      {(overview?.lowStock?.length ?? 0) > 0 && (
        <div className="detail-card" style={{ marginBottom: 16, borderColor: '#fecaca', background: '#fef2f2' }}>
          <h3 className="detail-card-subtitle" style={{ color: '#991b1b' }}>Low-stock alerts</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {overview.lowStock.map((i: any) => (
              <div key={i.id} style={{ fontSize: '0.86rem' }}>
                <strong>{i.sku}</strong> — {i.name}: {i.quantityOnHand} on hand (threshold {i.reorderThreshold})
              </div>
            ))}
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 16, marginBottom: 16 }}>
        <div className="detail-card">
          <h3 className="detail-card-subtitle">Add Catalog Item</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8 }}>
            <input className="search-input" placeholder="SKU" value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} />
            <input className="search-input" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            <select className="filter-select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
              <option value="meter">Meter</option>
              <option value="valve">Valve</option>
              <option value="pipe">Pipe</option>
              <option value="fitting">Fitting</option>
              <option value="sensor">Sensor</option>
              <option value="seal">Seal</option>
              <option value="other">Other</option>
            </select>
            <input className="search-input" placeholder="Unit" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} />
            <input className="search-input" placeholder="Qty on hand" value={form.quantityOnHand} onChange={(e) => setForm({ ...form, quantityOnHand: e.target.value })} />
            <input className="search-input" placeholder="Reorder threshold" value={form.reorderThreshold} onChange={(e) => setForm({ ...form, reorderThreshold: e.target.value })} />
            <input className="search-input" placeholder="Unit cost ETB" value={form.unitCostEtb} onChange={(e) => setForm({ ...form, unitCostEtb: e.target.value })} />
            <input className="search-input" placeholder="Bin / location" value={form.locationBin} onChange={(e) => setForm({ ...form, locationBin: e.target.value })} />
          </div>
          <button
            type="button"
            className="btn-primary-blue"
            style={{ marginTop: 10 }}
            disabled={busy || !form.sku.trim() || !form.name.trim()}
            onClick={() =>
              postJson('/api/admin/inventory/items', {
                sku: form.sku,
                name: form.name,
                category: form.category,
                unit: form.unit,
                quantityOnHand: Number(form.quantityOnHand) || 0,
                reorderThreshold: Number(form.reorderThreshold) || 0,
                unitCostEtb: Number(form.unitCostEtb) || 0,
                locationBin: form.locationBin || null,
              }).then((ok) => {
                if (ok) {
                  setForm({
                    sku: '',
                    name: '',
                    category: 'meter',
                    unit: 'ea',
                    quantityOnHand: '0',
                    reorderThreshold: '5',
                    unitCostEtb: '',
                    locationBin: '',
                  });
                }
              })
            }
          >
            Add Item
          </button>
        </div>

        <div className="detail-card">
          <h3 className="detail-card-subtitle">Stock Transaction</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 8 }}>
            <select
              className="filter-select"
              value={txForm.itemId}
              onChange={(e) => setTxForm({ ...txForm, itemId: e.target.value })}
            >
              <option value="">Select item…</option>
              {items.map((i) => (
                <option key={i.id} value={i.id}>{i.sku} — {i.name} ({i.quantityOnHand})</option>
              ))}
            </select>
            <select
              className="filter-select"
              value={txForm.transactionType}
              onChange={(e) => setTxForm({ ...txForm, transactionType: e.target.value })}
            >
              <option value="restock">Restock</option>
              <option value="issue_ticket">Issue to ticket</option>
              <option value="issue_pump">Issue to pump maint.</option>
              <option value="return">Return</option>
              <option value="adjustment">Adjustment (+/-)</option>
            </select>
            <input className="search-input" placeholder="Quantity" value={txForm.quantity} onChange={(e) => setTxForm({ ...txForm, quantity: e.target.value })} />
            {(txForm.transactionType === 'issue_ticket') && (
              <input className="search-input" placeholder="Ticket ID" value={txForm.ticketId} onChange={(e) => setTxForm({ ...txForm, ticketId: e.target.value })} />
            )}
            {(txForm.transactionType === 'issue_pump') && (
              <input className="search-input" placeholder="Pump maintenance ID" value={txForm.pumpMaintenanceId} onChange={(e) => setTxForm({ ...txForm, pumpMaintenanceId: e.target.value })} />
            )}
            <input className="search-input" placeholder="Notes" value={txForm.notes} onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })} />
          </div>
          <button
            type="button"
            className="btn-primary-blue"
            style={{ marginTop: 10 }}
            disabled={busy || !txForm.itemId || !txForm.quantity}
            onClick={() =>
              postJson('/api/admin/inventory/transactions', {
                itemId: txForm.itemId,
                transactionType: txForm.transactionType,
                quantity: Number(txForm.quantity),
                ticketId: txForm.ticketId || null,
                pumpMaintenanceId: txForm.pumpMaintenanceId || null,
                notes: txForm.notes || null,
              }).then((ok) => {
                if (ok) {
                  setTxForm({
                    itemId: txForm.itemId,
                    transactionType: 'restock',
                    quantity: '1',
                    ticketId: '',
                    pumpMaintenanceId: '',
                    notes: '',
                  });
                }
              })
            }
          >
            Apply Transaction
          </button>
        </div>
      </div>

      <div className="detail-card" style={{ overflowX: 'auto', marginBottom: 16 }}>
        <h3 className="detail-card-subtitle">Catalog</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Name</th>
              <th>Category</th>
              <th>On Hand</th>
              <th>Reorder At</th>
              <th>Unit Cost</th>
              <th>Bin</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => {
              const low = i.quantityOnHand <= i.reorderThreshold;
              return (
                <tr key={i.id}>
                  <td className="link-mono">{i.sku}</td>
                  <td>{i.name}</td>
                  <td>{i.category}</td>
                  <td><strong>{i.quantityOnHand}</strong> {i.unit}</td>
                  <td>{i.reorderThreshold}</td>
                  <td>{Number(i.unitCostEtb || 0).toLocaleString()} ETB</td>
                  <td>{i.locationBin ?? '—'}</td>
                  <td>
                    <span className={`status-badge ${low ? 'status-danger' : 'status-ok'}`}>
                      {low ? 'Low stock' : 'OK'}
                    </span>
                  </td>
                </tr>
              );
            })}
            {items.length === 0 && (
              <tr><td colSpan={8} className="text-muted-sm">No inventory items yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="detail-card" style={{ overflowX: 'auto' }}>
        <h3 className="detail-card-subtitle">Recent Transactions</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>When</th>
              <th>Type</th>
              <th>Delta</th>
              <th>After</th>
              <th>Ticket / Pump Maint.</th>
              <th>Notes</th>
            </tr>
          </thead>
          <tbody>
            {transactions.map((t) => (
              <tr key={t.id}>
                <td>{t.createdAt ? new Date(t.createdAt).toLocaleString() : '—'}</td>
                <td>{t.transactionType}</td>
                <td style={{ color: t.quantityDelta < 0 ? '#dc2626' : '#059669' }}>
                  {t.quantityDelta > 0 ? `+${t.quantityDelta}` : t.quantityDelta}
                </td>
                <td>{t.quantityAfter}</td>
                <td className="text-muted-sm">{t.ticketId || t.pumpMaintenanceId || '—'}</td>
                <td className="text-muted-sm">{t.notes ?? '—'}</td>
              </tr>
            ))}
            {transactions.length === 0 && (
              <tr><td colSpan={6} className="text-muted-sm">No transactions yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
