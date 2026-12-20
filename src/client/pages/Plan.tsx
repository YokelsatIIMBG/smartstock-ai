import { useEffect, useState } from 'react';
import type { MealPlan } from '../../engine/production.ts';
import { MEAL_NAMES } from '../../shared/types.ts';
import { addDays } from '../../shared/dates.ts';
import { api } from '../api.ts';
import { Field, Loading, Modal, PageHead, PermButton, useAction, useApi, useApp } from '../ui.tsx';
import { dateLabel, inr, kg, num } from '../format.ts';

interface PlanResp { date: string; cu: number; co: number; meals: MealPlan[] }

/** Quantity to cook: the approved quantity if the plan was approved, otherwise the suggestion. */
const effKg = (m: MealPlan, dishId: string, suggested: number) => m.approved?.dishes.find((x) => x.dishId === dishId)?.kg ?? suggested;

function ApproveModal({ plan, onClose }: { plan: MealPlan; onClose: () => void }) {
  const { run, busy } = useAction();
  const [vals, setVals] = useState<Record<string, { kg: string; reason: string }>>(() =>
    Object.fromEntries(plan.dishes.map((d) => {
      const o = plan.approved?.overrides.find((x) => x.dishId === d.dishId);
      return [d.dishId, { kg: String(o?.kg ?? d.plannedKg), reason: o?.reason ?? '' }];
    })));
  const [errs, setErrs] = useState<Record<string, string>>({});
  const submit = async () => {
    const e: Record<string, string> = {};
    const overrides: { dishId: string; kg: number; reason: string }[] = [];
    for (const d of plan.dishes) {
      const v = vals[d.dishId];
      const n = Number(v.kg);
      if (!Number.isFinite(n) || n < 0 || v.kg.trim() === '') { e[d.dishId] = 'Enter a quantity of 0 or more'; continue; }
      if (Math.abs(n - d.plannedKg) > 0.05) {
        if (v.reason.trim().length < 3) { e[d.dishId] = 'A changed quantity needs a reason (3+ characters)'; continue; }
        overrides.push({ dishId: d.dishId, kg: n, reason: v.reason.trim() });
      }
    }
    setErrs(e);
    if (Object.keys(e).length) return;
    try {
      await run(() => api('POST', '/api/plan/approve', { date: plan.date, meal: plan.meal, overrides }), `${MEAL_NAMES[plan.meal]} plan approved${overrides.length ? ` with ${overrides.length} change(s)` : ''}`);
      onClose();
    } catch { /* toast shown */ }
  };
  return (
    <Modal title={`Approve ${MEAL_NAMES[plan.meal].toLowerCase()} plan · ${dateLabel(plan.date)}`} onClose={onClose}
      footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={busy} onClick={submit}>Approve plan</button></>}>
      <p className="muted small">Planned covers: <strong>{num(plan.plannedCovers)}</strong>. Change a quantity only when you know something the forecast does not; a reason is required and is stored in the audit log.</p>
      <table>
        <thead><tr><th>Dish</th><th className="num">Suggested</th><th className="num">Approve (kg)</th><th>Reason for change</th></tr></thead>
        <tbody>
          {plan.dishes.map((d) => (
            <tr key={d.dishId}>
              <td>{d.name}</td>
              <td className="num">{kg(d.plannedKg)}</td>
              <td className="num"><input type="number" min={0} step={0.5} aria-label={`${d.name} kg`} className={errs[d.dishId] ? 'invalid' : ''} value={vals[d.dishId].kg} onChange={(e) => setVals({ ...vals, [d.dishId]: { ...vals[d.dishId], kg: e.target.value } })} /></td>
              <td>
                <input aria-label={`Reason for ${d.name}`} placeholder="Only if changed" value={vals[d.dishId].reason} onChange={(e) => setVals({ ...vals, [d.dishId]: { ...vals[d.dishId], reason: e.target.value } })} style={{ width: '100%' }} />
                {errs[d.dishId] && <div className="err">{errs[d.dishId]}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Modal>
  );
}

export function PlanPage({ initialDate }: { initialDate: string | null }) {
  const { meta } = useApp();
  const minD = meta.today;
  const maxD = addDays(meta.today, 27);
  const [date, setDate] = useState(initialDate && initialDate >= minD && initialDate <= maxD ? initialDate : addDays(meta.today, 1));
  const [cu, setCu] = useState('');
  const [co, setCo] = useState('');
  const [approving, setApproving] = useState<MealPlan | null>(null);
  const [showIng, setShowIng] = useState(false);
  useEffect(() => { if (initialDate && initialDate >= minD && initialDate <= maxD) setDate(initialDate); }, [initialDate, minD, maxD]);
  const cuOk = cu === '' || (Number(cu) >= 0 && Number(cu) <= 10000);
  const coOk = co === '' || (Number(co) >= 0 && Number(co) <= 10000);
  const qs = `date=${date}${cu !== '' && cuOk ? `&cu=${cu}` : ''}${co !== '' && coOk ? `&co=${co}` : ''}`;
  const { data, error, reload } = useApi<PlanResp>(date >= minD && date <= maxD ? `/api/plan?${qs}` : null);
  const ingName = (id: string) => meta.lookups.ingredients.find((i) => i.id === id);

  const header = (
    <PageHead title="Production plan" sub="How much to cook, per dish, from the forecast and the cost of running short vs over-producing.">
      <label className="row small">Date <input type="date" value={date} min={minD} max={maxD} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Plan date" /></label>
      <button onClick={() => window.print()}>Print kitchen sheet</button>
      <a className="btn" href={`/api/export/plan?date=${date}`} download>Export CSV</a>
    </PageHead>
  );
  if (date < minD || date > maxD) return <>{header}<div className="card"><p className="err">Choose a date between {dateLabel(minD)} and {dateLabel(maxD)}.</p></div></>;
  if (!data) return <>{header}<Loading error={error} onRetry={reload} /></>;

  const totalPlanned = data.meals.reduce((a, m) => a + m.dishes.reduce((b, d) => b + effKg(m, d.dishId, d.plannedKg), 0), 0);
  const totalHabit = data.meals.every((m) => m.habitTotalKg !== null) ? data.meals.reduce((a, m) => a + (m.habitTotalKg ?? 0), 0) : null;
  const diffRs = data.meals.reduce((a, m) => a + m.dishes.reduce((b, d) => b + (d.habitKg === null ? 0 : (effKg(m, d.dishId, d.plannedKg) - d.habitKg) * d.costPerKg), 0), 0);
  const ingTotals = new Map<string, number>();
  for (const m of data.meals) for (const i of m.ingredients) ingTotals.set(i.ingredientId, (ingTotals.get(i.ingredientId) ?? 0) + i.qty);
  const q = data.meals[0].q;

  return (
    <>
      {header}
      <div className="print-only"><h1>Kitchen production sheet · {dateLabel(date)}</h1><p>{meta.site} · SIMULATED DATA (prototype) · printed {new Date().toLocaleString('en-IN')}</p></div>
      <div className="grid g3 no-print" style={{ marginBottom: 16 }}>
        <div className="card">
          <h3>Cost trade-off (what-if)</h3>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <Field label="Cost of a short cover, Cu (₹)" error={cuOk ? undefined : '0 – 10,000'} hint={`Saved setting: ₹${data.cu}`}><input type="number" value={cu} placeholder={String(data.cu)} onChange={(e) => setCu(e.target.value)} style={{ width: 120 }} className={cuOk ? '' : 'invalid'} /></Field>
            <Field label="Cost of a wasted cover, Co (₹)" error={coOk ? undefined : '0 – 10,000'} hint={`Saved setting: ₹${data.co}`}><input type="number" value={co} placeholder={String(data.co)} onChange={(e) => setCo(e.target.value)} style={{ width: 120 }} className={coOk ? '' : 'invalid'} /></Field>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>Service level q = Cu ÷ (Cu + Co) = <strong>{num(q * 100, 1)}%</strong>. Higher q cooks more to avoid running short. {(cu || co) && <button className="ghost small" onClick={() => { setCu(''); setCo(''); }}>Reset</button>}</p>
        </div>
        <div className="card">
          <h3>Day total</h3>
          <div className="kpi" style={{ border: 0 }}><div className="value">{kg(totalPlanned, 0)}</div></div>
          <p className="small muted" style={{ margin: 0 }}>{totalHabit !== null ? <>Same weekday last week ({dateLabel(data.meals[0].habitDate ?? '', false)}): {kg(totalHabit, 0)} cooked.</> : 'No comparable day last week.'}</p>
        </div>
        <div className="card">
          <h3>Versus cooking like last week</h3>
          <div className="kpi" style={{ border: 0 }}><div className={`value ${diffRs < 0 ? 'good' : diffRs > 0 ? 'bad' : ''}`}>{diffRs <= 0 ? '−' : '+'}{inr(Math.abs(diffRs))}</div></div>
          <p className="small muted" style={{ margin: 0 }}>Ingredient cost of the plan minus last week's quantities. Illustrative what-if on simulated data, not a measured saving.</p>
        </div>
      </div>
      <div className="grid g3">
        {data.meals.map((m) => (
          <div className="card" key={m.meal}>
            <div className="row">
              <h2 style={{ margin: 0 }}>{MEAL_NAMES[m.meal]}</h2>
              {m.approved ? <span className="badge b-ok">Approved by {meta.roleLabels[m.approved.approvedBy]}</span> : <span className="badge b-grey">Not approved</span>}
              <div className="spacer" />
              <PermButton perm="plan:approve" className="small primary no-print" onClick={() => setApproving(m)} disabled={date < meta.today}>{m.approved ? 'Re-approve' : 'Approve'}</PermButton>
            </div>
            <p className="small muted">
              Forecast {num(m.forecast.p50)} (range {num(m.forecast.p10)}–{num(m.forecast.p90)}) · plan for <strong>{num(m.plannedCovers)} covers</strong> (×{m.quantileFactor}) · {m.forecast.dayType}{m.forecast.note ? `: ${m.forecast.note}` : ''}
            </p>
            <table>
              <thead><tr><th>Dish</th><th className="num">Cook</th><th className="num">Last wk</th><th className="num">Δ</th></tr></thead>
              <tbody>
                {m.dishes.map((d) => {
                  const ov = m.approved?.overrides.find((o) => o.dishId === d.dishId);
                  const cook = effKg(m, d.dishId, d.plannedKg);
                  const diff = d.habitKg === null ? null : Math.round((cook - d.habitKg) * 10) / 10;
                  return (
                    <tr key={d.dishId}>
                      <td>{d.name}{ov && <div className="small" style={{ color: 'var(--purple)' }}>Changed from {kg(d.plannedKg)}: {ov.reason}</div>}</td>
                      <td className="num" style={{ whiteSpace: 'nowrap' }}><strong>{kg(cook)}</strong></td>
                      <td className="num muted" style={{ whiteSpace: 'nowrap' }}>{kg(d.habitKg)}</td>
                      <td className={`num ${diff !== null && diff < 0 ? 'good' : ''}`}>{diff === null ? '—' : `${diff > 0 ? '+' : ''}${num(diff, 1)}`}</td>
                    </tr>
                  );
                })}
                <tr><td><strong>Total</strong></td><td className="num" style={{ whiteSpace: 'nowrap' }}><strong>{kg(m.dishes.reduce((a, d) => a + effKg(m, d.dishId, d.plannedKg), 0))}</strong></td><td className="num muted" style={{ whiteSpace: 'nowrap' }}>{kg(m.habitTotalKg)}</td><td /></tr>
              </tbody>
            </table>
            <p className="small muted" style={{ marginBottom: 0 }}>Ingredient cost ≈ {inr(m.costPerCover)} per cover (simulated prices).</p>
          </div>
        ))}
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="row"><h2 style={{ margin: 0 }}>Ingredients to issue from store ({ingTotals.size})</h2><div className="spacer" /><button className="small no-print" onClick={() => setShowIng((s) => !s)} aria-expanded={showIng}>{showIng ? 'Hide' : 'Show'}</button></div>
        {(showIng || false) && (
          <table style={{ marginTop: 10 }}>
            <thead><tr><th>Ingredient</th><th className="num">Quantity</th></tr></thead>
            <tbody>{[...ingTotals].sort((a, b) => (ingName(a[0])?.name ?? '').localeCompare(ingName(b[0])?.name ?? '')).map(([id, qn]) => <tr key={id}><td>{ingName(id)?.name ?? id}</td><td className="num">{num(qn, 1)} {ingName(id)?.unit}</td></tr>)}</tbody>
          </table>
        )}
      </div>
      {approving && <ApproveModal plan={approving} onClose={() => setApproving(null)} />}
    </>
  );
}
