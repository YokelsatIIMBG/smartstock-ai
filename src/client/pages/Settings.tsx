import { useEffect, useState } from 'react';
import type { AuditEntry, Settings } from '../../shared/types.ts';
import { api, fieldErrors } from '../api.ts';
import { Confirm, DataTable, Field, Loading, PageHead, PermButton, useAction, useApi, useApp } from '../ui.tsx';
import { num } from '../format.ts';

const FIELDS: { key: keyof Settings; label: string; hint: string; step?: number; text?: boolean }[] = [
  { key: 'siteName', label: 'Site name', hint: 'Shown in the header and printouts', text: true },
  { key: 'enrolled', label: 'Default enrolled diners', hint: 'Used when a day has no calendar entry' },
  { key: 'cu', label: 'Cost of a short cover, Cu (₹)', hint: 'Cost of a diner who cannot be served (substitute, complaint)' },
  { key: 'co', label: 'Cost of a wasted cover, Co (₹)', hint: 'Ingredient + fuel + labour of one uneaten portion' },
  { key: 'reviewPeriodDays', label: 'Order review period (days)', hint: 'How often orders are placed' },
  { key: 'horizonDays', label: 'Forecast horizon (days)', hint: '7 – 28' },
  { key: 'trainingWindowDays', label: 'Training window (days)', hint: 'History used for base rate and weekday factors' },
  { key: 'spikeThresholdPct', label: 'Demand-change alert threshold (%)', hint: 'Alert when forecast differs this much from last week' },
  { key: 'wasteAnomalyMultiplier', label: 'Waste anomaly multiplier', hint: 'Alert when leftovers exceed this × the usual share', step: 0.1 },
];

const MS_MAP = [
  ['T1', 'Rayfin + Fabric apps', 'GA', 'Hosting, data store and sign-in for the production app', 'JSON file store, simulated roles'],
  ['T2', 'Power BI data apps', 'Preview', 'Management dashboards on the same data', 'Built-in dashboard screens'],
  ['T3', 'Fabric IQ ontology + Fabric data agent', 'Agent GA; ontology preview', 'Plain-language questions over governed kitchen data', 'Rule-based insight sentences'],
  ['T4', 'Microsoft-Decision-1.1', 'GA', 'Benchmark the forecast / plan decisions', 'Transparent baseline forecast + newsvendor rule'],
  ['T5', 'Foundry continuous improvement', 'Core GA', 'Monitor and improve any AI component after go-live', 'Hold-out accuracy vs naive benchmark'],
];

export function SettingsPage() {
  const { meta, can, toast, role } = useApp();
  const { data, error, reload } = useApi<Settings>('/api/settings');
  const audit = useApi<AuditEntry[]>('/api/audit?limit=300');
  const { run, busy } = useAction();
  const [f, setF] = useState<Record<string, string>>({});
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [reset, setReset] = useState(false);
  useEffect(() => { if (data) setF(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]))); }, [data]);
  const dirty = data && FIELDS.some((x) => String(data[x.key]) !== f[x.key]);
  const save = async () => {
    try {
      const body = Object.fromEntries(FIELDS.map((x) => [x.key, x.text ? f[x.key] : f[x.key]]));
      await run(() => api('PUT', '/api/settings', body), 'Settings saved; forecasts and plans recalculated');
      setErrs({});
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <>
      <PageHead title="Settings & about" sub="Planning parameters, audit trail and what this prototype is (and is not)." />
      <div className="grid g2" style={{ alignItems: 'start', marginBottom: 16 }}>
        <div className="card">
          <h2>Planning parameters</h2>
          {!data ? <Loading error={error} onRetry={reload} /> : (
            <>
              {!can('settings:write') && <p className="notice">Read-only for the {meta.roleLabels[role]} role. Switch the simulated role to Kitchen manager to edit.</p>}
              <div className="form-grid">
                {FIELDS.map((x) => (
                  <Field key={x.key} label={x.label} hint={x.hint} error={errs[x.key]}>
                    <input type={x.text ? 'text' : 'number'} step={x.step} disabled={!can('settings:write')} value={f[x.key] ?? ''} className={errs[x.key] ? 'invalid' : ''} onChange={(e) => setF({ ...f, [x.key]: e.target.value })} />
                  </Field>
                ))}
              </div>
              {f.cu && f.co && Number(f.cu) + Number(f.co) > 0 && <p className="small muted">Service level q = {num((Number(f.cu) / (Number(f.cu) + Number(f.co))) * 100, 1)}%.</p>}
              {errs._ && <p className="err">{errs._}</p>}
              <div className="row" style={{ marginTop: 12 }}>
                <PermButton perm="settings:write" className="primary" disabled={busy || !dirty} onClick={save}>Save settings</PermButton>
                <button disabled={!dirty} onClick={() => { setF(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]))); setErrs({}); }}>Discard changes</button>
              </div>
            </>
          )}
        </div>
        <div className="card">
          <h2>About this prototype</h2>
          <p><span className="badge b-sim">SIMULATED DATA</span> {meta.description}</p>
          <ul className="small">
            <li>Generated with a fixed random seed ({meta.seed}) so every run shows the same numbers. Demo date is fixed at {meta.today}.</li>
            <li>The forecast is a transparent statistical baseline (calendar × weekday × menu × trend, with a range from past errors). It is not a trained machine-learning model and has not been validated on real kitchen data.</li>
            <li>Savings and accuracy figures in the app are computed on simulated data. They show that the method works end to end; they are not evidence of real-world results.</li>
            <li>Roles are simulated with a selector; there is no real sign-in. Data is stored in a local JSON file.</li>
          </ul>
          <h3>Adapters in use</h3>
          <ul className="small">{Object.entries(meta.adapters).map(([k, v]) => <li key={k}><strong>{k}</strong>: {v}</li>)}</ul>
          <h3>Production mapping (Microsoft Ignite 2026 research, Stage 5)</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>#</th><th>Technology</th><th>Status</th><th>Role in production</th><th>Prototype stand-in</th></tr></thead>
              <tbody>{MS_MAP.map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} className="small">{i === 2 ? <span className={`badge ${c.includes('review') ? 'b-medium' : 'b-ok'}`}>{c}</span> : c}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <p className="small muted">None of these services is called by the prototype. Status as recorded in the project's source register; check before deployment.</p>
          <div className="row" style={{ marginTop: 12 }}>
            <PermButton perm="demo:reset" className="danger" onClick={() => setReset(true)}>Reset demo data</PermButton>
          </div>
        </div>
      </div>
      <div className="card">
        <div className="row" style={{ marginBottom: 8 }}><h2 style={{ margin: 0 }}>Audit log</h2><span className="muted small">Append-only record of every change made in the app</span><div className="spacer" /><a className="btn small" href="/api/export/audit" download>Export CSV</a></div>
        {!audit.data ? <Loading error={audit.error} onRetry={audit.reload} /> : (
          <DataTable rows={audit.data} rowKey={(r) => r.id}
            cols={[
              { key: 'ts', label: 'Time', render: (r) => new Date(r.ts).toLocaleString('en-IN') },
              { key: 'role', label: 'Role', render: (r) => (r.role === 'system' ? 'system' : meta.roleLabels[r.role]) },
              { key: 'action', label: 'Action' }, { key: 'entity', label: 'Entity' }, { key: 'summary', label: 'Summary' },
            ]} />
        )}
      </div>
      {reset && <Confirm title="Reset demo data?" text="All changes made in the app (records, waste entries, orders, settings, audit log) are replaced with the original simulated dataset. This cannot be undone." confirmLabel="Reset" danger
        onConfirm={() => { run(() => api('POST', '/api/admin/reset-demo'), 'Demo data reset').then(() => toast('Reloaded simulated dataset')).catch(() => undefined); }} onClose={() => setReset(false)} />}
    </>
  );
}
