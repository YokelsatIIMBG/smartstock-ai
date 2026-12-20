import { useMemo, useState } from 'react';
import type { ForecastPoint, HoldoutResult } from '../../engine/forecast.ts';
import { MEAL_NAMES, type Meal } from '../../shared/types.ts';
import { DataTable, Drawer, Loading, PageHead, Seg, useApi, useApp } from '../ui.tsx';
import { CoversChart, type CoverPoint } from '../charts.tsx';
import { dateLabel, num, pct, shortDate } from '../format.ts';

type Model = {
  meal: Meal; origin: string; windowDays: number; baseRate: number; baseN: number;
  dow: { value: number; n: number }[]; dayType: Record<string, { value: number; n: number }>;
  menu: Record<string, { value: number; n: number }>; trend: { value: number; n: number }; residualP10: number; residualP90: number;
};
interface Fc { today: string; days: number; points: ForecastPoint[]; recent: { date: string; meal: Meal; actual: number }[]; holdout: HoldoutResult | null; models: Record<Meal, Model> }

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DT_BADGE: Record<string, string> = { normal: 'b-grey', exam: 'b-purple', holiday: 'b-info', event: 'b-teal', vacation: 'b-medium' };

export function ForecastPage() {
  const { meta } = useApp();
  const [days, setDays] = useState(14);
  const [meal, setMeal] = useState<'all' | Meal>('all');
  const [sel, setSel] = useState<ForecastPoint | null>(null);
  const { data, error, reload } = useApi<Fc>(`/api/forecast?days=${days}`);
  const dish = (id: string | null) => (id ? meta.lookups.dishes.find((d) => d.id === id)?.name ?? id : '—');

  const series = useMemo<CoverPoint[]>(() => {
    if (!data) return [];
    const m = new Map<string, CoverPoint>();
    const inMeal = (x: Meal) => meal === 'all' || x === meal;
    for (const r of data.recent.filter((x) => inMeal(x.meal))) {
      const v = m.get(r.date) ?? { date: r.date, actual: 0, forecast: null, p10: null, p90: null, naive: null };
      v.actual = (v.actual ?? 0) + r.actual; m.set(r.date, v);
    }
    for (const f of data.points.filter((x) => inMeal(x.meal))) {
      const v = m.get(f.date) ?? { date: f.date, actual: null, forecast: 0, p10: 0, p90: 0, naive: 0 };
      v.forecast = (v.forecast ?? 0) + f.p50; v.p10 = (v.p10 ?? 0) + f.p10; v.p90 = (v.p90 ?? 0) + f.p90; v.naive = (v.naive ?? 0) + (f.naive ?? 0);
      m.set(f.date, v);
    }
    return [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [data, meal]);

  if (!data) return <><PageHead title="Demand forecast" /><Loading error={error} onRetry={reload} /></>;
  const rows = data.points.filter((p) => meal === 'all' || p.meal === meal);
  const ho = data.holdout;
  const mdl = data.models[meal === 'all' ? 'L' : meal];

  return (
    <>
      <PageHead title="Demand forecast" sub="Covers per meal: baseline statistical model with a P10–P90 range. Click a row to see how it was calculated.">
        <Seg label="Meal" value={meal} onChange={setMeal} options={[{ v: 'all', l: 'All meals' }, { v: 'B', l: 'Breakfast' }, { v: 'L', l: 'Lunch' }, { v: 'D', l: 'Dinner' }]} />
        <Seg label="Horizon" value={days} onChange={setDays} options={[{ v: 7, l: '7 d' }, { v: 14, l: '14 d' }, { v: 28, l: '28 d' }]} />
        <a className="btn" href="/api/export/forecast" download>Export CSV</a>
      </PageHead>
      <div className="card" style={{ marginBottom: 16 }}>
        <CoversChart data={series} today={data.today} showNaive height={300} />
      </div>
      <div className="grid g2" style={{ marginBottom: 16 }}>
        <div className="card">
          <h2>Hold-out accuracy by meal</h2>
          {ho ? (
            <>
              <p className="muted small">Fitted on data before {dateLabel(ho.from)}, then compared with actual covers {dateLabel(ho.from, false)} – {dateLabel(ho.to, false)}. Lower is better. Simulated data.</p>
              <table>
                <thead><tr><th>Meal</th><th className="num">Model MAPE</th><th className="num">Naive MAPE</th><th className="num">Model bias</th></tr></thead>
                <tbody>
                  {(['B', 'L', 'D'] as Meal[]).map((m) => (
                    <tr key={m}><td>{MEAL_NAMES[m]}</td><td className="num">{pct(ho.byMeal[m].model.mape)}</td><td className="num">{pct(ho.byMeal[m].naive.mape)}</td><td className="num">{pct(ho.byMeal[m].model.bias)}</td></tr>
                  ))}
                  <tr><td><strong>All</strong></td><td className="num"><strong>{pct(ho.model.mape)}</strong></td><td className="num">{pct(ho.naive.mape)}</td><td className="num">{pct(ho.model.bias)}</td></tr>
                </tbody>
              </table>
            </>
          ) : <p className="muted">Not enough history.</p>}
        </div>
        <div className="card">
          <h2>Model factors ({meal === 'all' ? 'lunch shown' : MEAL_NAMES[meal]})</h2>
          <p className="muted small">Base attendance rate {num(mdl.baseRate * 100, 1)}% of enrolled (n = {mdl.baseN} normal days in the last {mdl.windowDays} days). Trend ×{mdl.trend.value}. Factors are shrunk toward 1 when based on few days.</p>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Weekday</th>{mdl.dow.map((_, i) => <th key={i} className="num">{WD[i]}</th>)}</tr></thead>
              <tbody><tr><td>Factor</td>{mdl.dow.map((f, i) => <td key={i} className="num">×{f.value}</td>)}</tr></tbody>
            </table>
            <table style={{ marginTop: 8 }}>
              <thead><tr><th>Day type</th>{Object.keys(mdl.dayType).map((k) => <th key={k} className="num">{k}</th>)}</tr></thead>
              <tbody><tr><td>Factor (n days)</td>{Object.entries(mdl.dayType).map(([k, f]) => <td key={k} className="num">{k === 'normal' ? <span className="muted">base ×1</span> : <>×{f.value} <span className="muted small">({f.n})</span></>}</td>)}</tr></tbody>
            </table>
          </div>
        </div>
      </div>
      <div className="card">
        <h2>Forecast table</h2>
        <DataTable rows={rows} rowKey={(r) => r.date + r.meal} onRow={setSel} max={60}
          cols={[
            { key: 'date', label: 'Date', render: (r) => `${WD[new Date(r.date + 'T00:00:00Z').getUTCDay()]} ${shortDate(r.date)}` },
            { key: 'meal', label: 'Meal', render: (r) => MEAL_NAMES[r.meal] },
            { key: 'dayType', label: 'Day type', render: (r) => <span className={`badge ${DT_BADGE[r.dayType]}`}>{r.dayType}</span> },
            { key: 'mainDishId', label: 'Main dish', render: (r) => dish(r.mainDishId) },
            { key: 'p10', label: 'P10', num: true, render: (r) => num(r.p10) },
            { key: 'p50', label: 'Forecast (P50)', num: true, render: (r) => <strong>{num(r.p50)}</strong> },
            { key: 'p90', label: 'P90', num: true, render: (r) => num(r.p90) },
            { key: 'naive', label: 'Same day last week', num: true, render: (r) => num(r.naive) },
            { key: 'enrolled', label: 'Enrolled', num: true, render: (r) => num(r.enrolled) },
          ]} />
      </div>
      {sel && (
        <Drawer title={`${MEAL_NAMES[sel.meal]} · ${dateLabel(sel.date)}`} onClose={() => setSel(null)}>
          <p>How the P50 forecast of <strong>{num(sel.p50)} covers</strong> was built (multiplicative baseline):</p>
          <table>
            <tbody>
              <tr><td>Enrolled diners</td><td className="num">{num(sel.enrolled)}</td></tr>
              <tr><td>× Base attendance rate</td><td className="num">{num(sel.factors.baseRate, 3)}</td></tr>
              <tr><td>× Weekday factor ({WD[new Date(sel.date + 'T00:00:00Z').getUTCDay()]})</td><td className="num">{num(sel.factors.dow, 3)}</td></tr>
              <tr><td>× Day-type factor ({sel.dayType}{sel.note ? `: ${sel.note}` : ''})</td><td className="num">{num(sel.factors.dayType, 3)}</td></tr>
              <tr><td>× Menu factor ({dish(sel.mainDishId)})</td><td className="num">{num(sel.factors.menu, 3)}</td></tr>
              <tr><td>× Trend (last 14 vs previous days)</td><td className="num">{num(sel.factors.trend, 3)}</td></tr>
              <tr><td><strong>= P50 forecast</strong> (capped at enrolled)</td><td className="num"><strong>{num(sel.p50)}</strong></td></tr>
              <tr><td>Range from past errors (P10 – P90)</td><td className="num">{num(sel.p10)} – {num(sel.p90)}</td></tr>
              <tr><td>Benchmark: same day last week</td><td className="num">{num(sel.naive)}</td></tr>
            </tbody>
          </table>
          <p className="muted small" style={{ marginTop: 12 }}>Every factor comes from the recorded history shown in Data → Daily records. In production this would be replaced or benchmarked against a managed forecasting service; see Settings → About.</p>
          <a className="btn primary" href={`#/plan?date=${sel.date}`}>Open production plan for this day</a>
        </Drawer>
      )}
    </>
  );
}
