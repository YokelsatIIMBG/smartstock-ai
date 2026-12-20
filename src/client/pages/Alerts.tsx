import { useState } from 'react';
import type { Alert } from '../../engine/alerts.ts';
import { api } from '../api.ts';
import { Empty, Loading, PageHead, PermButton, Seg, SEV_CLASS, useAction, useApi } from '../ui.tsx';
import { dateLabel } from '../format.ts';

const CODE_LABEL: Record<Alert['code'], string> = {
  STOCKOUT_RISK: 'Stock-out risk', EXPIRY_RISK: 'Expiry risk', DEMAND_SPIKE: 'Demand change', WASTE_ANOMALY: 'Waste anomaly', DATA_GAP: 'Missing data', PO_PENDING: 'Order pending',
};

export function AlertsPage() {
  const { data, error, reload } = useApi<Alert[]>('/api/alerts');
  const [sev, setSev] = useState<'all' | Alert['severity']>('all');
  const [code, setCode] = useState<'all' | Alert['code']>('all');
  const [showAck, setShowAck] = useState(false);
  const { run, busy } = useAction();
  const head = <PageHead title="Alerts" sub="Rule-based alerts from stock, forecast, waste and data checks. Each alert states its reason and a suggested action." />;
  if (!data) return <>{head}<Loading error={error} onRetry={reload} /></>;
  const shown = data.filter((a) => (sev === 'all' || a.severity === sev) && (code === 'all' || a.code === code) && (showAck || !a.acknowledged));
  const codes = [...new Set(data.map((a) => a.code))];
  return (
    <>
      {head}
      <div className="row" style={{ marginBottom: 12 }}>
        <Seg label="Severity" value={sev} onChange={setSev} options={[{ v: 'all', l: 'All' }, { v: 'high', l: `High (${data.filter((a) => a.severity === 'high' && !a.acknowledged).length})` }, { v: 'medium', l: 'Medium' }, { v: 'info', l: 'Info' }]} />
        <select aria-label="Alert type" value={code} onChange={(e) => setCode(e.target.value as typeof code)}>
          <option value="all">All types</option>
          {codes.map((c) => <option key={c} value={c}>{CODE_LABEL[c]}</option>)}
        </select>
        <label className="row small"><input type="checkbox" checked={showAck} onChange={(e) => setShowAck(e.target.checked)} /> Show acknowledged ({data.filter((a) => a.acknowledged).length})</label>
      </div>
      {shown.length === 0 && <div className="card"><Empty>No alerts match these filters.</Empty></div>}
      {shown.map((a) => (
        <div key={a.id} className={`alert-item ${a.severity}${a.acknowledged ? ' ack' : ''}`}>
          <div style={{ minWidth: 110 }}>
            <span className={`badge ${SEV_CLASS[a.severity]}`}>{a.severity}</span>
            <div className="small muted" style={{ marginTop: 4 }}>{CODE_LABEL[a.code]}</div>
          </div>
          <div style={{ flex: 1 }}>
            <strong>{a.title}</strong>
            <div className="small">{a.reason}</div>
            <div className="small"><strong>Action:</strong> {a.action}</div>
            <div className="small muted">{dateLabel(a.date)}</div>
          </div>
          <div className="row" style={{ alignSelf: 'center' }}>
            <a className="btn small" href={a.link}>Open</a>
            {a.acknowledged ? <span className="badge b-ok">Acknowledged</span> : (
              <PermButton perm="alerts:ack" className="small" disabled={busy} onClick={() => { run(() => api('POST', '/api/alerts/ack', { id: a.id }), 'Alert acknowledged').catch(() => undefined); }}>Acknowledge</PermButton>
            )}
          </div>
        </div>
      ))}
    </>
  );
}
