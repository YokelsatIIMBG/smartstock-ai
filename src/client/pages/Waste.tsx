import { useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { KpiSet } from '../../engine/kpi.ts';
import type { Classification } from '../../engine/classify.ts';
import { MEAL_NAMES, MEALS, type Meal, type WasteEntry, type WasteReason } from '../../shared/types.ts';
import { addDays } from '../../shared/dates.ts';
import { api, fieldErrors } from '../api.ts';
import { DataTable, Field, Loading, PageHead, PermButton, Seg, useAction, useApi, useApp, Confirm } from '../ui.tsx';
import { C } from '../charts.tsx';
import { dateLabel, inr, kg, num, pct, shortDate } from '../format.ts';

interface WasteResp {
  from: string; to: string; entries: WasteEntry[]; totalEntries: number; kpis: KpiSet;
  byDish: { dishId: string; name: string; kg: number; rs: number; preparedKg: number; pct: number }[];
  byWeekdayMeal: { weekday: number; meal: Meal; leftoverPct: number; avgLeftoverKg: number; n: number }[];
  series: { date: string; leftoverKg: number; plateKg: number; spoilageKg: number }[];
  annual: { from: string; to: string; overproductionRs: number; plateRs: number; spoilageRs: number; totalRs: number; overproductionKg: number };
}
const REASON_LABEL: Record<WasteReason, string> = { overproduction: 'Over-production (leftover)', plate: 'Plate waste', spoilage: 'Spoilage (raw stock)', prep: 'Preparation loss', other: 'Other' };
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function heat(p: number) {
  const t = Math.min(1, p / 25);
  return `rgba(245, 158, 11, ${0.08 + t * 0.8})`;
}

function QuickEntry() {
  const { meta } = useApp();
  const { run, busy } = useAction();
  const blank = { date: meta.today, meal: 'L' as Meal, dishId: '', ingredientId: '', kg: '', reason: 'overproduction' as WasteReason, note: '' };
  const [f, setF] = useState(blank);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [sugg, setSugg] = useState<Classification | null>(null);
  const dishes = meta.lookups.dishes.filter((d) => d.meals.includes(f.meal));
  // Clear stale field errors as soon as the user changes the inputs they refer to.
  useEffect(() => { setErrs({}); }, [f.dishId, f.ingredientId, f.kg, f.reason, f.date, f.meal]);
  useEffect(() => {
    if (f.note.trim().length < 3) { setSugg(null); return; }
    const t = setTimeout(() => { api<Classification>('POST', '/api/waste/classify', { note: f.note }).then(setSugg).catch(() => setSugg(null)); }, 300);
    return () => clearTimeout(t);
  }, [f.note]);
  const submit = async () => {
    setErrs({});
    const body = { ...f, dishId: f.reason === 'spoilage' ? null : f.dishId || null, ingredientId: f.reason === 'spoilage' ? f.ingredientId || null : null };
    if (f.reason === 'spoilage' && !f.ingredientId) { setErrs({ ingredientId: 'Choose the spoiled ingredient' }); return; }
    if (f.reason === 'overproduction' && !f.dishId) { setErrs({ dishId: 'Choose the dish' }); return; }
    try {
      await run(() => api('POST', '/api/waste', body), `Logged ${f.kg} kg (${REASON_LABEL[f.reason].toLowerCase()})`);
      setF({ ...blank, date: f.date, meal: f.meal });
      setSugg(null);
    } catch (e) { setErrs(fieldErrors(e)); }
  };
  return (
    <div className="card">
      <h2>Log waste</h2>
      <div className="form-grid">
        <Field label="Date" error={errs.date}><input type="date" value={f.date} max={meta.today} min={addDays(meta.today, -60)} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
        <Field label="Meal" error={errs.meal}><select value={f.meal} onChange={(e) => setF({ ...f, meal: e.target.value as Meal, dishId: '' })}>{MEALS.map((m) => <option key={m} value={m}>{MEAL_NAMES[m]}</option>)}</select></Field>
        <Field label="Reason" error={errs.reason}><select value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value as WasteReason })}>{(Object.keys(REASON_LABEL) as WasteReason[]).map((r) => <option key={r} value={r}>{REASON_LABEL[r]}</option>)}</select></Field>
        {f.reason === 'spoilage' ? (
          <Field label="Ingredient" error={errs.ingredientId}><select value={f.ingredientId} className={errs.ingredientId ? 'invalid' : ''} onChange={(e) => setF({ ...f, ingredientId: e.target.value })}><option value="">Choose…</option>{meta.lookups.ingredients.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
        ) : (
          <Field label={f.reason === 'overproduction' ? 'Dish' : 'Dish (optional)'} error={errs.dishId}><select value={f.dishId} className={errs.dishId ? 'invalid' : ''} onChange={(e) => setF({ ...f, dishId: e.target.value })}><option value="">{f.reason === 'overproduction' ? 'Choose…' : 'Mixed / not dish-specific'}</option>{dishes.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        )}
        <Field label="Quantity (kg)" error={errs.kg}><input type="number" min={0} step={0.1} value={f.kg} className={errs.kg ? 'invalid' : ''} onChange={(e) => setF({ ...f, kg: e.target.value })} /></Field>
      </div>
      <div style={{ marginTop: 12 }}>
        <Field label="Note (optional)" error={errs.note}><input value={f.note} maxLength={200} placeholder="e.g. rice left over, rain kept students away" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {sugg && sugg.matched && sugg.reason !== f.reason && (
          <div className="notice blue" style={{ marginTop: 8 }}>
            Suggested reason from the note: <strong>{REASON_LABEL[sugg.reason]}</strong> (matched the word “{sugg.matched}”). <button className="small" onClick={() => setF({ ...f, reason: sugg.reason })}>Use suggestion</button>
            <div className="small muted">Classifier: {sugg.provider}. You decide the final reason.</div>
          </div>
        )}
      </div>
      {errs._ && <p className="err">{errs._}</p>}
      <div className="row" style={{ marginTop: 12 }}><PermButton perm="waste:write" className="primary" onClick={submit} disabled={busy}>Save entry</PermButton></div>
    </div>
  );
}

export function WastePage() {
  const { meta } = useApp();
  const [days, setDays] = useState(28);
  const [cut, setCut] = useState(30);
  const [del, setDel] = useState<WasteEntry | null>(null);
  const { run } = useAction();
  const to = meta.today;
  const { data, error, reload } = useApi<WasteResp>(`/api/waste?from=${addDays(to, -(days - 1))}&to=${to}`);
  const head = (
    <PageHead title="Waste" sub="Where food is wasted, by reason, dish and meal. Log today's waste below.">
      <Seg label="Period" value={days} onChange={setDays} options={[{ v: 7, l: '7 days' }, { v: 28, l: '28 days' }, { v: 90, l: '90 days' }]} />
      <a className="btn" href="/api/export/waste" download>Export CSV</a>
    </PageHead>
  );
  if (!data) return <>{head}<QuickEntry /><div style={{ height: 16 }} /><Loading error={error} onRetry={reload} /></>;
  const k = data.kpis;
  const dishName = (id: string | null) => (id ? meta.lookups.dishes.find((d) => d.id === id)?.name ?? id : '');
  const ingName = (id: string | null) => (id ? meta.lookups.ingredients.find((d) => d.id === id)?.name ?? id : '');
  const saving = (data.annual.overproductionRs * cut) / 100;

  return (
    <>
      {head}
      <div className="grid g6" style={{ marginBottom: 16 }}>
        {[
          ['Total waste', kg(k.totalWasteKg, 0)], ['Waste value', inr(k.totalWasteRs)], ['Food waste of prepared', pct(k.foodWastePct)],
          ['Over-production', kg(k.wasteKg.overproduction, 0)], ['Plate waste', kg(k.wasteKg.plate, 0)], ['Spoilage', kg(k.wasteKg.spoilage, 1)],
        ].map(([l, v]) => <div key={l} className="card"><div className="kpi" style={{ border: 0 }}><div className="label">{l}</div><div className="value" style={{ fontSize: 22 }}>{v}</div></div></div>)}
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <QuickEntry />
        <div className="card">
          <h2>What-if: cut over-production</h2>
          <p className="small muted">Last 12 months of simulated records: over-production cost {inr(data.annual.overproductionRs)} ({kg(data.annual.overproductionKg, 0)}).</p>
          <label className="field">Reduce over-production by {cut}%
            <input type="range" min={0} max={60} step={5} value={cut} onChange={(e) => setCut(Number(e.target.value))} aria-valuetext={`${cut}%`} />
          </label>
          <div className="kpi" style={{ border: 0 }}><div className="label">Illustrative annual ingredient saving</div><div className="value good">{inr(saving)}</div></div>
          <p className="small muted" style={{ marginBottom: 0 }}>Arithmetic on simulated data (cost × percentage). Not a forecast of real savings; the business case in the report uses sourced ranges.</p>
        </div>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Daily waste by reason (kg)</h2>
          <div style={{ height: 260 }} role="img" aria-label="Stacked bar chart of daily waste by reason">
            <ResponsiveContainer>
              <BarChart data={data.series} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tickFormatter={shortDate} minTickGap={20} tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} width={48} />
                <Tooltip labelFormatter={(l) => dateLabel(String(l))} formatter={(v, n) => [kg(v as number), String(n)]} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="leftoverKg" stackId="a" name="Over-production" fill={C.leftover} isAnimationActive={false} />
                <Bar dataKey="plateKg" stackId="a" name="Plate" fill={C.plate} isAnimationActive={false} />
                <Bar dataKey="spoilageKg" stackId="a" name="Spoilage" fill={C.spoilage} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div className="card">
          <h2>Leftover cost by dish</h2>
          <div style={{ height: 260 }} role="img" aria-label="Bar chart of leftover cost by dish">
            <ResponsiveContainer>
              <BarChart data={data.byDish.slice(0, 8)} layout="vertical" margin={{ top: 4, right: 16, bottom: 0, left: 8 }}>
                <CartesianGrid stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" tickFormatter={(v) => inr(v)} tick={{ fontSize: 11 }} />
                <YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11 }} />
                <Tooltip formatter={(v) => [inr(v as number), 'Leftover cost']} />
                <Bar dataKey="rs" name="Leftover cost" fill={C.leftover} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Leftover % of prepared, by weekday and meal</h2>
          <table className="heat">
            <thead><tr><th>Meal</th>{WD.map((d) => <th key={d} className="num">{d}</th>)}</tr></thead>
            <tbody>
              {MEALS.map((m) => (
                <tr key={m}>
                  <td>{MEAL_NAMES[m]}</td>
                  {WD.map((_, wd) => {
                    const c = data.byWeekdayMeal.find((x) => x.weekday === wd && x.meal === m);
                    return <td key={wd} className="cell" style={{ background: c ? heat(c.leftoverPct) : undefined }} title={c ? `${c.n} meals, avg ${c.avgLeftoverKg} kg left` : 'no data'}>{c ? `${num(c.leftoverPct, 0)}%` : '—'}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Darker = more food left over. Use it to target specific meals.</p>
        </div>
        <div className="card">
          <h2>Dish detail</h2>
          <DataTable rows={data.byDish} rowKey={(r) => r.dishId} max={8}
            cols={[{ key: 'name', label: 'Dish' }, { key: 'preparedKg', label: 'Prepared', num: true, render: (r) => kg(r.preparedKg, 0) }, { key: 'kg', label: 'Left over', num: true, render: (r) => kg(r.kg, 0) }, { key: 'pct', label: '%', num: true, render: (r) => pct(r.pct) }, { key: 'rs', label: 'Cost', num: true, render: (r) => inr(r.rs) }]} />
        </div>
      </div>
      <div className="card">
        <h2>Entries ({num(data.totalEntries)} in period{data.totalEntries > data.entries.length ? `, latest ${data.entries.length} shown` : ''})</h2>
        <DataTable rows={data.entries} rowKey={(r) => r.id}
          cols={[
            { key: 'date', label: 'Date', render: (r) => dateLabel(r.date, false) },
            { key: 'meal', label: 'Meal', render: (r) => MEAL_NAMES[r.meal] },
            { key: 'item', label: 'Dish / ingredient', render: (r) => dishName(r.dishId) || ingName(r.ingredientId) || 'Mixed' },
            { key: 'kg', label: 'kg', num: true, render: (r) => num(r.kg, 1) },
            { key: 'reason', label: 'Reason', render: (r) => REASON_LABEL[r.reason] },
            { key: 'note', label: 'Note' },
            { key: 'source', label: 'Source', render: (r) => <span className={`badge ${r.source === 'user' ? 'b-teal' : 'b-grey'}`}>{r.source === 'user' ? 'entered' : 'seed'}</span> },
            { key: 'act', label: '', render: (r) => (r.source === 'user' ? <PermButton perm="waste:write" className="small danger" onClick={() => setDel(r)}>Delete</PermButton> : null) },
          ]} />
      </div>
      {del && <Confirm title="Delete waste entry?" text={`${del.kg} kg on ${dateLabel(del.date)} (${REASON_LABEL[del.reason]}). The deletion is recorded in the audit log.`} confirmLabel="Delete" danger
        onConfirm={() => { run(() => api('DELETE', `/api/waste/${del.id}`), 'Entry deleted').catch(() => undefined); }} onClose={() => setDel(null)} />}
    </>
  );
}
