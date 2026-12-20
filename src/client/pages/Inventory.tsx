import { useState } from 'react';
import type { StockRow, LotProjection } from '../../engine/reorder.ts';
import type { PurchaseOrder, StockLot, StockMovement, Supplier } from '../../shared/types.ts';
import { addDays } from '../../shared/dates.ts';
import { api, fieldErrors } from '../api.ts';
import { Confirm, DataTable, Field, Loading, Modal, PageHead, PermButton, Seg, StatusBadge, useAction, useApi, useApp } from '../ui.tsx';
import { dateLabel, inr, num, qty } from '../format.ts';

interface Inv { today: string; rows: StockRow[]; lots: StockLot[]; projections: LotProjection[]; pos: PurchaseOrder[]; suppliers: Supplier[]; movements: StockMovement[] }

function ReceiveModal({ onClose, ingredientId }: { onClose: () => void; ingredientId?: string }) {
  const { meta } = useApp();
  const { run, busy } = useAction();
  const first = meta.lookups.ingredients.find((i) => i.id === ingredientId) ?? meta.lookups.ingredients[0];
  const [f, setF] = useState({ ingredientId: first.id, qty: '', expiryDate: addDays(meta.today, first.shelfLifeDays), costPerUnit: String(first.costPerUnit) });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const ing = meta.lookups.ingredients.find((i) => i.id === f.ingredientId)!;
  const submit = async () => {
    try {
      await run(() => api('POST', '/api/inventory/receive', { ...f, poId: null }), `Received ${f.qty} ${ing.unit} of ${ing.name}`);
      onClose();
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <Modal title="Receive goods (without a PO)" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={submit} disabled={busy}>Receive</button></>}>
      <div className="form-grid">
        <Field label="Ingredient" error={errs.ingredientId}>
          <select value={f.ingredientId} onChange={(e) => { const i = meta.lookups.ingredients.find((x) => x.id === e.target.value)!; setF({ ...f, ingredientId: i.id, expiryDate: addDays(meta.today, i.shelfLifeDays), costPerUnit: String(i.costPerUnit) }); }}>
            {meta.lookups.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </Field>
        <Field label={`Quantity (${ing.unit})`} error={errs.qty}><input type="number" min={0} value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} className={errs.qty ? 'invalid' : ''} /></Field>
        <Field label="Expiry date" error={errs.expiryDate ?? errs._}><input type="date" value={f.expiryDate} min={meta.today} onChange={(e) => setF({ ...f, expiryDate: e.target.value })} /></Field>
        <Field label={`Cost per ${ing.unit} (₹)`} error={errs.costPerUnit}><input type="number" min={0} value={f.costPerUnit} onChange={(e) => setF({ ...f, costPerUnit: e.target.value })} /></Field>
      </div>
      {errs._ && <p className="err">{errs._}</p>}
    </Modal>
  );
}

function AdjustModal({ lot, onClose }: { lot: StockLot; onClose: () => void }) {
  const { meta } = useApp();
  const { run, busy } = useAction();
  const ing = meta.lookups.ingredients.find((i) => i.id === lot.ingredientId);
  const [f, setF] = useState({ qtyDelta: '', reason: '' });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = async () => {
    try {
      await run(() => api('POST', '/api/inventory/adjust', { lotId: lot.id, ...f }), `Lot ${lot.id} adjusted`);
      onClose();
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <Modal title={`Adjust lot ${lot.id} · ${ing?.name}`} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={submit} disabled={busy}>Save adjustment</button></>}>
      <p className="muted small">On hand: {qty(lot.qty, ing?.unit ?? '')} · expires {dateLabel(lot.expiryDate)}. Use a negative number for issues, spoilage or count corrections.</p>
      <div className="form-grid">
        <Field label={`Change (${ing?.unit})`} error={errs.qtyDelta}><input type="number" value={f.qtyDelta} onChange={(e) => setF({ ...f, qtyDelta: e.target.value })} className={errs.qtyDelta ? 'invalid' : ''} placeholder="e.g. -2.5" /></Field>
        <Field label="Reason" error={errs.reason}><input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} className={errs.reason ? 'invalid' : ''} placeholder="e.g. physical count" /></Field>
      </div>
      {errs._ && <p className="err">{errs._}</p>}
    </Modal>
  );
}

export function InventoryPage({ sub }: { sub: string | null }) {
  const { meta } = useApp();
  const tab = (['stock', 'lots', 'orders', 'movements'].includes(sub ?? '') ? sub : 'stock') as 'stock' | 'lots' | 'orders' | 'movements';
  const [filter, setFilter] = useState<'all' | 'attention'>('attention');
  const [receive, setReceive] = useState<{ ingredientId?: string } | null>(null);
  const [adjust, setAdjust] = useState<StockLot | null>(null);
  const [confirm, setConfirm] = useState<{ po: PurchaseOrder; action: string } | null>(null);
  const { data, error, reload } = useApi<Inv>('/api/inventory');
  const { run, busy } = useAction();
  const ingName = (id: string) => meta.lookups.ingredients.find((i) => i.id === id);
  const supName = (id: string) => meta.lookups.suppliers.find((s) => s.id === id)?.name ?? id;

  const head = (
    <PageHead title="Inventory & orders" sub="Stock on hand, days of cover, expiry risk and suggested orders (reorder covers lead time + review period at P50, plus safety stock from the forecast range).">
      <PermButton perm="inventory:write" onClick={() => setReceive({})}>Receive goods</PermButton>
      <a className="btn" href="/api/export/stock" download>Export CSV</a>
    </PageHead>
  );
  if (!data) return <>{head}<Loading error={error} onRetry={reload} /></>;

  const attention = data.rows.filter((r) => r.status !== 'ok');
  const suggested = data.rows.filter((r) => r.suggestedQty > 0);
  const bySupplier = new Map<string, StockRow[]>();
  for (const r of suggested) bySupplier.set(r.ingredient.supplierId, [...(bySupplier.get(r.ingredient.supplierId) ?? []), r]);
  const openPo = (supplierId: string) => data.pos.some((p) => p.supplierId === supplierId && p.status === 'draft');

  const draftPo = async (supplierId: string, rows: StockRow[]) => {
    await run(() => api('POST', '/api/po', {
      supplierId, note: 'Created from suggested quantities',
      lines: rows.map((r) => ({ ingredientId: r.ingredient.id, qty: r.suggestedQty, unitCost: r.ingredient.costPerUnit })),
    }), `Draft PO created for ${supName(supplierId)}`).catch(() => undefined);
    window.location.hash = '#/inventory/orders';
  };
  const poAction = (po: PurchaseOrder, action: string) => run(() => api('POST', `/api/po/${po.id}/${action}`), `${po.id}: ${action} done`).catch(() => undefined);

  const tabs = (
    <div className="tabs" role="tablist">
      {[['stock', `Stock (${attention.length} need attention)`], ['lots', `Lots (${data.lots.length})`], ['orders', `Purchase orders (${data.pos.filter((p) => !['received', 'cancelled'].includes(p.status)).length} open)`], ['movements', 'Movements']].map(([id, l]) => (
        <a key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'on' : ''} href={`#/inventory/${id}`}>{l}</a>
      ))}
    </div>
  );

  return (
    <>
      {head}
      {tabs}
      {tab === 'stock' && (
        <>
          {suggested.length > 0 && (
            <div className="card" style={{ marginBottom: 16 }}>
              <h2>Suggested orders</h2>
              <div className="grid g3">
                {[...bySupplier].map(([sid, rows]) => (
                  <div key={sid} className="card flat">
                    <strong>{supName(sid)}</strong>
                    <ul className="small" style={{ paddingLeft: 18 }}>{rows.map((r) => <li key={r.ingredient.id}>{r.ingredient.name}: {qty(r.suggestedQty, r.ingredient.unit)} ({inr(r.suggestedQty * r.ingredient.costPerUnit)})</li>)}</ul>
                    <PermButton perm="po:create" className="small primary" disabled={busy || openPo(sid)} title={openPo(sid) ? 'A draft PO for this supplier already exists' : undefined} onClick={() => draftPo(sid, rows)}>
                      {openPo(sid) ? 'Draft already open' : 'Create draft PO'}
                    </PermButton>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="card">
            <div className="row" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Stock status</h2><div className="spacer" /><Seg label="Filter" value={filter} onChange={setFilter} options={[{ v: 'attention', l: `Needs attention (${attention.length})` }, { v: 'all', l: `All (${data.rows.length})` }]} /></div>
            <DataTable rows={filter === 'all' ? data.rows : attention} rowKey={(r) => r.ingredient.id} empty="Nothing needs attention."
              cols={[
                { key: 'name', label: 'Ingredient', sort: (r) => r.ingredient.name, render: (r) => r.ingredient.name },
                { key: 'status', label: 'Status', render: (r) => <StatusBadge s={r.status} /> },
                { key: 'onHand', label: 'On hand', num: true, render: (r) => qty(r.onHand, r.ingredient.unit) },
                { key: 'onOrder', label: 'On order', num: true, render: (r) => qty(r.onOrder, r.ingredient.unit) },
                { key: 'avgDaily', label: 'Avg daily need', num: true, render: (r) => qty(r.avgDaily, r.ingredient.unit) },
                { key: 'daysOfCover', label: 'Days of cover', num: true, sort: (r) => r.daysOfCover ?? 999, render: (r) => (r.daysOfCover === null ? '—' : num(r.daysOfCover, 1)) },
                { key: 'nearestExpiry', label: 'Nearest expiry', render: (r) => (r.nearestExpiry ? dateLabel(r.nearestExpiry, false) : '—') },
                { key: 'expiryValueAtRisk', label: 'Value at risk', num: true, render: (r) => (r.expiryValueAtRisk ? inr(r.expiryValueAtRisk) : '—') },
                { key: 'suggestedQty', label: 'Suggested order', num: true, render: (r) => (r.suggestedQty ? <strong>{qty(r.suggestedQty, r.ingredient.unit)}</strong> : '—') },
                { key: 'lead', label: 'Lead time', num: true, sort: (r) => r.ingredient.leadTimeDays, render: (r) => `${r.ingredient.leadTimeDays} d` },
              ]} />
          </div>
        </>
      )}
      {tab === 'lots' && (
        <div className="card">
          <p className="muted small">Lots are used first-expiry-first-out. "Projected unused" assumes the forecast P50 demand.</p>
          <DataTable rows={data.lots} rowKey={(l) => l.id}
            cols={[
              { key: 'id', label: 'Lot' },
              { key: 'ing', label: 'Ingredient', sort: (l) => ingName(l.ingredientId)?.name ?? '', render: (l) => ingName(l.ingredientId)?.name },
              { key: 'qty', label: 'Quantity', num: true, render: (l) => qty(l.qty, ingName(l.ingredientId)?.unit ?? '') },
              { key: 'receivedDate', label: 'Received', render: (l) => dateLabel(l.receivedDate, false) },
              { key: 'expiryDate', label: 'Expiry', render: (l) => <span className={l.expiryDate <= addDays(meta.today, 2) ? 'bad' : ''}>{dateLabel(l.expiryDate, false)}</span> },
              { key: 'proj', label: 'Projected unused', num: true, sort: (l) => data.projections.find((p) => p.lotId === l.id)?.projectedUnused ?? 0, render: (l) => { const p = data.projections.find((x) => x.lotId === l.id); return p && p.projectedUnused > 0 ? <span className="bad">{qty(p.projectedUnused, ingName(l.ingredientId)?.unit ?? '')} ({inr(p.valueAtRisk)})</span> : '—'; } },
              { key: 'act', label: '', render: (l) => <PermButton perm="inventory:write" className="small" onClick={() => setAdjust(l)}>Adjust</PermButton> },
            ]} />
        </div>
      )}
      {tab === 'orders' && (
        <div className="grid" style={{ gap: 12 }}>
          {data.pos.length === 0 && <div className="card"><p className="muted">No purchase orders yet. Create one from Stock → Suggested orders.</p></div>}
          {data.pos.map((po) => {
            const total = po.lines.reduce((a, l) => a + l.qty * l.unitCost, 0);
            return (
              <div className="card" key={po.id}>
                <div className="row">
                  <h2 style={{ margin: 0 }}>{po.id}</h2><StatusBadge s={po.status} />
                  <span className="muted small">{supName(po.supplierId)} · created {dateLabel(po.createdDate, false)} · expected {dateLabel(po.expectedDate, false)}{po.approvedBy ? ` · approved by ${meta.roleLabels[po.approvedBy]}` : ''}</span>
                  <div className="spacer" />
                  {po.status === 'draft' && <PermButton perm="po:approve" className="small primary" disabled={busy} onClick={() => poAction(po, 'approve')}>Approve</PermButton>}
                  {po.status === 'approved' && <PermButton perm="po:send" className="small primary" disabled={busy} onClick={() => poAction(po, 'send')}>Mark sent</PermButton>}
                  {(po.status === 'approved' || po.status === 'sent') && <PermButton perm="po:receive" className="small" disabled={busy} onClick={() => setConfirm({ po, action: 'receive' })}>Receive</PermButton>}
                  {['draft', 'approved', 'sent'].includes(po.status) && <PermButton perm="po:cancel" className="small danger" disabled={busy} onClick={() => setConfirm({ po, action: 'cancel' })}>Cancel</PermButton>}
                  <a className="btn small" href={`/api/po/${po.id}/export.csv`} download>CSV</a>
                </div>
                <table style={{ marginTop: 8 }}>
                  <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Line total</th></tr></thead>
                  <tbody>
                    {po.lines.map((l) => <tr key={l.ingredientId}><td>{ingName(l.ingredientId)?.name}</td><td className="num">{qty(l.qty, ingName(l.ingredientId)?.unit ?? '')}</td><td className="num">{inr(l.unitCost)}</td><td className="num">{inr(l.qty * l.unitCost)}</td></tr>)}
                    <tr><td colSpan={3}><strong>Total</strong> <span className="muted small">(simulated prices)</span></td><td className="num"><strong>{inr(total)}</strong></td></tr>
                  </tbody>
                </table>
                {po.note && <p className="small muted" style={{ marginBottom: 0 }}>Note: {po.note}</p>}
              </div>
            );
          })}
        </div>
      )}
      {tab === 'movements' && (
        <div className="card">
          <DataTable rows={data.movements} rowKey={(m) => m.id} empty="No stock movements yet."
            cols={[
              { key: 'date', label: 'Date', render: (m) => dateLabel(m.date, false) },
              { key: 'type', label: 'Type' },
              { key: 'ing', label: 'Ingredient', render: (m) => ingName(m.ingredientId)?.name },
              { key: 'qty', label: 'Quantity', num: true, render: (m) => qty(m.qty, ingName(m.ingredientId)?.unit ?? '') },
              { key: 'lotId', label: 'Lot' },
              { key: 'reason', label: 'Reason' },
              { key: 'role', label: 'By', render: (m) => (m.role === 'system' ? 'system' : meta.roleLabels[m.role]) },
            ]} />
        </div>
      )}
      {receive && <ReceiveModal ingredientId={receive.ingredientId} onClose={() => setReceive(null)} />}
      {adjust && <AdjustModal lot={adjust} onClose={() => setAdjust(null)} />}
      {confirm && (
        <Confirm title={confirm.action === 'receive' ? `Receive ${confirm.po.id}?` : `Cancel ${confirm.po.id}?`}
          text={confirm.action === 'receive' ? 'This adds every line to stock as new lots (expiry = today + shelf life). It cannot be undone except by stock adjustments.' : 'The order will be marked cancelled. This cannot be undone.'}
          confirmLabel={confirm.action === 'receive' ? 'Receive all lines' : 'Cancel order'} danger={confirm.action === 'cancel'}
          onConfirm={() => poAction(confirm.po, confirm.action)} onClose={() => setConfirm(null)} />
      )}
    </>
  );
}
