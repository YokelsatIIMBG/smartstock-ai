import { useState } from 'react';
import type { KpiSet } from '../../engine/kpi.ts';
import type { Alert } from '../../engine/alerts.ts';
import type { Insight } from '../../engine/insights.ts';
import type { Accuracy } from '../../engine/stats.ts';
import { Loading, PageHead, Seg, SEV_CLASS, useApi, useApp } from '../ui.tsx';
import { CoversChart, type CoverPoint } from '../charts.tsx';
import { dateLabel, inr, num, pct } from '../format.ts';

interface Dash {
  today: string; from: string; to: string; days: number; kpis: KpiSet; prev: KpiSet;
  accuracy: { model: Accuracy; naive: Accuracy; from: string; to: string } | null;
  series: CoverPoint[]; alerts: Alert[]; alertCount: number; insights: Insight[];
}

function Delta({ now, before, goodWhenDown, unit = '%' }: { now: number; before: number; goodWhenDown: boolean; unit?: string }) {
  if (!before) return <span className="delta muted">no previous period</span>;
  const d = unit === 'pp' ? now - before : ((now - before) / before) * 100;
  if (Math.abs(d) < 0.05) return <span className="delta muted">no change vs previous period</span>;
  const good = goodWhenDown ? d < 0 : d > 0;
  return <span className={`delta ${good ? 'good' : 'bad'}`}>{d > 0 ? '▲' : '▼'} {num(Math.abs(d), 1)}{unit === 'pp' ? ' pp' : '%'} vs previous {unit === 'pp' ? 'period' : 'period'}</span>;
}

export function Dashboard() {
  const { meta } = useApp();
  const [days, setDays] = useState(28);
  const { data, error, reload } = useApi<Dash>(`/api/dashboard?days=${days}`);
  if (!data) return <><PageHead title="Dashboard" /><Loading error={error} onRetry={reload} /></>;
  const k = data.kpis;
  const p = data.prev;
  const tiles = [
    { label: 'Covers served', value: num(k.covers), d: <Delta now={k.covers} before={p.covers} goodWhenDown={false} />, href: '#/forecast', hint: 'Sum of actual diners over all meals' },
    { label: 'Food waste (of prepared)', value: pct(k.foodWastePct), d: <Delta now={k.foodWastePct} before={p.foodWastePct} goodWhenDown unit="pp" />, href: '#/waste', hint: 'Leftover + plate + spoilage kg ÷ prepared kg' },
    { label: 'Waste value', value: inr(k.totalWasteRs), d: <Delta now={k.totalWasteRs} before={p.totalWasteRs} goodWhenDown />, href: '#/waste', hint: 'Ingredient cost of wasted food (simulated prices)' },
    { label: 'Serving waste / cover', value: `${num(k.servingWasteGPerCover, 0)} g`, d: <Delta now={k.servingWasteGPerCover} before={p.servingWasteGPerCover} goodWhenDown />, href: '#/waste', hint: 'Leftover + plate waste grams per diner served' },
    { label: 'Food cost / cover', value: inr(k.foodCostPerCover), d: <Delta now={k.foodCostPerCover} before={p.foodCostPerCover} goodWhenDown />, href: '#/plan', hint: 'Ingredient cost of food prepared ÷ covers' },
    { label: 'Meals that ran short', value: num(k.stockoutMeals), d: <Delta now={k.stockoutMeals} before={p.stockoutMeals} goodWhenDown />, href: '#/data/records', hint: 'Meals with recorded shortfall covers' },
  ];
  return (
    <>
      <PageHead title="Dashboard" sub={<>Recorded period {dateLabel(data.from)} – {dateLabel(data.to)} · {meta.site}</>}>
        <Seg label="Period" value={days} onChange={setDays} options={[{ v: 7, l: '7 days' }, { v: 28, l: '28 days' }, { v: 90, l: '90 days' }]} />
      </PageHead>
      <div className="grid g6" style={{ marginBottom: 16 }}>
        {tiles.map((t) => (
          <button key={t.label} className="card kpi" onClick={() => { window.location.hash = t.href; }} title={t.hint} aria-label={`${t.label}: ${t.value}. ${t.hint}. Open details`}>
            <div className="label">{t.label}</div>
            <div className="value">{t.value}</div>
            {t.d}
          </button>
        ))}
      </div>
      <div className="grid g-21" style={{ marginBottom: 16 }}>
        <div className="card">
          <div className="row"><h2>Daily covers: last 28 days and next 14 days</h2><div className="spacer" /><a href="#/forecast" className="small">Open forecast →</a></div>
          <CoversChart data={data.series} today={data.today} />
          <p className="muted small" style={{ margin: '6px 0 0' }}>Forecast = transparent baseline model (calendar, weekday, menu, trend). The shaded band is the P10–P90 range from past errors. Not a machine-learning prediction.</p>
        </div>
        <div className="card">
          <h2>Forecast accuracy (hold-out)</h2>
          {data.accuracy ? (
            <>
              <p className="muted small">Last 14 recorded days ({dateLabel(data.accuracy.from, false)} – {dateLabel(data.accuracy.to, false)}), model fitted only on earlier data.</p>
              <table>
                <thead><tr><th>Method</th><th className="num">MAPE</th><th className="num">WAPE</th><th className="num">Bias</th></tr></thead>
                <tbody>
                  <tr><td><strong>SmartStock baseline</strong></td><td className="num">{pct(data.accuracy.model.mape)}</td><td className="num">{pct(data.accuracy.model.wape)}</td><td className="num">{pct(data.accuracy.model.bias)}</td></tr>
                  <tr><td>Same day last week</td><td className="num">{pct(data.accuracy.naive.mape)}</td><td className="num">{pct(data.accuracy.naive.wape)}</td><td className="num">{pct(data.accuracy.naive.bias)}</td></tr>
                </tbody>
              </table>
              <p className="muted small">Measured on simulated data only: it shows the method works end to end, not how accurate it would be in a real kitchen.</p>
            </>
          ) : <p className="muted">Not enough history to evaluate.</p>}
        </div>
      </div>
      <div className="grid g2">
        <div className="card">
          <div className="row"><h2>Open alerts ({data.alertCount})</h2><div className="spacer" /><a href="#/alerts" className="small">All alerts →</a></div>
          {data.alerts.length === 0 && <p className="muted">No open alerts.</p>}
          {data.alerts.map((a) => (
            <a key={a.id} href={a.link} className={`alert-item ${a.severity}`} style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className={`badge ${SEV_CLASS[a.severity]}`}>{a.severity}</span>
              <div><strong>{a.title}</strong><div className="muted small">{a.action}</div></div>
            </a>
          ))}
        </div>
        <div className="card">
          <div className="row"><h2>Insights</h2><div className="spacer" /><a href="#/insights" className="small">All insights →</a></div>
          {data.insights.map((i) => (
            <div key={i.id} className="alert-item insight">
              <div><strong>{i.title}</strong><div className="small">{i.text}</div></div>
            </div>
          ))}
          <p className="muted small">Generated by rules from the numbers on screen (offline). No language model is called.</p>
        </div>
      </div>
    </>
  );
}
