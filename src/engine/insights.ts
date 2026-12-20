// F6: insights built ONLY from computed values (Stage 6 §A4). Default InsightsProvider = rule-based (offline).
// Production mapping (Stage 5 T3): a Fabric data agent could answer free-form questions on the same governed numbers.
import type { Meal } from '../shared/types.ts';
import { MEAL_NAMES } from '../shared/types.ts';
import { addDays, WEEKDAY_NAMES, weekday } from '../shared/dates.ts';
import type { EngineContext } from './context.ts';
import { kpis, wasteByDish } from './kpi.ts';
import { planDay } from './production.ts';
import { projectExpiry } from './reorder.ts';
import { median, round } from './stats.ts';

export interface Insight { id: string; kind: 'waste' | 'shortage' | 'accuracy' | 'calendar' | 'stock' | 'plan'; title: string; text: string; basis: string; link: string }

const inr = (x: number) => '₹' + Math.round(x).toLocaleString('en-IN');
const kg = (x: number) => `${round(x, 0).toLocaleString('en-IN')} kg`;

export function computeInsights(ctx: EngineContext): Insight[] {
  const { s } = ctx;
  const out: Insight[] = [];
  const last = ctx.lastRecordDate;
  if (!last) return out;
  const from8 = addDays(last, -55);

  // 1 & 2: recurring over-production and shortage by weekday × meal over the last 8 weeks.
  const leftBy = new Map<string, number>();
  for (const w of s.waste) if (w.reason === 'overproduction' && w.date >= from8) leftBy.set(`${w.date}|${w.meal}`, (leftBy.get(`${w.date}|${w.meal}`) ?? 0) + w.kg);
  const recs = s.records.filter((r) => r.date >= from8 && r.date <= last);
  const pct = (r: (typeof recs)[number]) => {
    const prep = r.dishes.reduce((a, d) => a + d.preparedKg, 0);
    return prep > 0 ? (leftBy.get(`${r.date}|${r.meal}`) ?? 0) / prep : 0;
  };
  const medPct = median(recs.map(pct));
  const groups = new Map<string, typeof recs>();
  for (const r of recs) groups.set(`${weekday(r.date)}|${r.meal}`, [...(groups.get(`${weekday(r.date)}|${r.meal}`) ?? []), r]);
  let bestOver: { key: string; hits: number; n: number; avgKg: number } | null = null;
  let bestShort: { key: string; hits: number; n: number; avgShort: number } | null = null;
  for (const [key, rs] of groups) {
    const over = rs.filter((r) => pct(r) > 1.5 * medPct);
    const avgKg = over.length ? over.reduce((a, r) => a + (leftBy.get(`${r.date}|${r.meal}`) ?? 0), 0) / over.length : 0;
    if (!bestOver || over.length > bestOver.hits || (over.length === bestOver.hits && avgKg > bestOver.avgKg)) bestOver = { key, hits: over.length, n: rs.length, avgKg };
    const short = rs.filter((r) => r.shortfallCovers > 0);
    const avgShort = short.length ? short.reduce((a, r) => a + r.shortfallCovers, 0) / short.length : 0;
    if (!bestShort || short.length > bestShort.hits || (short.length === bestShort.hits && avgShort > bestShort.avgShort)) bestShort = { key, hits: short.length, n: rs.length, avgShort };
  }
  const label = (key: string) => { const [wd, m] = key.split('|'); return `${WEEKDAY_NAMES[Number(wd)]} ${MEAL_NAMES[m as Meal].toLowerCase()}`; };
  if (bestOver && bestOver.hits >= 3) {
    out.push({
      id: 'over-pattern', kind: 'waste', link: '#/waste',
      title: `${label(bestOver.key)} is over-produced most often`,
      text: `${label(bestOver.key)} had high leftovers on ${bestOver.hits} of the last ${bestOver.n} weeks (average ${kg(bestOver.avgKg)} left over on those days).`,
      basis: `"High" = leftover share above 1.5 × the median of all meals in the period (${round(medPct * 100, 1)}%). Records ${from8} to ${last}.`,
    });
  }
  if (bestShort && bestShort.hits >= 2) {
    out.push({
      id: 'short-pattern', kind: 'shortage', link: '#/forecast',
      title: `${label(bestShort.key)} runs short most often`,
      text: `${label(bestShort.key)} ran short on ${bestShort.hits} of the last ${bestShort.n} weeks (average ${round(bestShort.avgShort, 0)} covers short). The forecast's menu factor accounts for popular dishes.`,
      basis: `Short = actual covers above cooked covers in the daily record. Records ${from8} to ${last}.`,
    });
  }

  // 3: costliest waste dish in the last 28 days.
  const from28 = addDays(last, -27);
  const byDish = wasteByDish(ctx, from28, last);
  if (byDish[0] && byDish[0].rs > 0) {
    const k = kpis(ctx, from28, last);
    out.push({
      id: 'top-dish', kind: 'waste', link: '#/waste',
      title: `${byDish[0].name} is the costliest leftover`,
      text: `${byDish[0].name} accounted for ${kg(byDish[0].kg)} of leftovers (${inr(byDish[0].rs)}) in the last 28 days, ${round((byDish[0].rs / Math.max(1, k.wasteRs.overproduction)) * 100, 0)}% of over-production cost.`,
      basis: `Leftovers valued at ingredient cost per cooked kg. Records ${from28} to ${last}.`,
    });
  }

  // 4: forecast accuracy (honest comparison with the naive benchmark).
  const ho = ctx.holdout();
  if (ho) {
    const better = ho.model.mape < ho.naive.mape;
    out.push({
      id: 'accuracy', kind: 'accuracy', link: '#/forecast',
      title: better ? 'The forecast beats "same day last week"' : 'The naive benchmark is as good or better right now',
      text: `On the hold-out period ${ho.from} to ${ho.to}, forecast MAPE was ${ho.model.mape}% vs ${ho.naive.mape}% for the seasonal-naive benchmark (bias ${ho.model.bias > 0 ? '+' : ''}${ho.model.bias}%).`,
      basis: `Model fitted only on data before ${ho.from}; ${ho.model.n} meal services evaluated. Simulated data.`,
    });
  }

  // 5: calendar effects in the next 14 days.
  const next = ctx.forecast.filter((f) => f.date >= ctx.today && f.date < addDays(ctx.today, 14));
  const special = [...new Set(next.filter((f) => f.dayType !== 'normal').map((f) => f.date))];
  if (special.length) {
    const firstDt = next.find((f) => f.dayType !== 'normal')!;
    const covNext = next.reduce((a, f) => a + f.p50, 0);
    const covNormal = next.reduce((a, f) => a + (f.naive ?? f.p50), 0);
    out.push({
      id: 'calendar', kind: 'calendar', link: '#/forecast',
      title: `${special.length} non-normal day(s) in the next 14 days`,
      text: `Starting ${firstDt.date} (${firstDt.dayType}${firstDt.note ? `: ${firstDt.note}` : ''}). Forecast covers for the 14 days total ${covNext.toLocaleString('en-IN')} vs ${covNormal.toLocaleString('en-IN')} on a "same as last week" basis: adjust perishable orders.`,
      basis: 'Calendar entered by the committee; day-type factors estimated from past days of the same type.',
    });
  }

  // 6: stock value at risk of expiry.
  const risk = projectExpiry(ctx).filter((p) => p.valueAtRisk > 0);
  if (risk.length) {
    const tot = risk.reduce((a, p) => a + p.valueAtRisk, 0);
    const names = [...new Set(risk.map((p) => s.ingredients.find((i) => i.id === p.ingredientId)?.name))].slice(0, 4).join(', ');
    out.push({
      id: 'expiry', kind: 'stock', link: '#/inventory',
      title: `${inr(tot)} of stock may expire unused`,
      text: `${risk.length} lot(s) (${names}) are projected to have stock left at expiry, given the forecast.`,
      basis: 'FIFO-by-expiry projection of forecast P50 ingredient use.',
    });
  }

  // 7: tomorrow's plan vs habit (what-if, illustrative).
  const tomorrow = addDays(ctx.today, 1);
  const plans = planDay(ctx, tomorrow);
  const diff = plans.reduce((a, p) => a + (p.habitTotalKg === null ? 0 : p.plannedTotalKg - p.habitTotalKg), 0);
  const diffRs = plans.reduce((a, p) => a + p.dishes.reduce((b, d) => b + (d.diffRs ?? 0), 0), 0);
  if (plans.every((p) => p.habitTotalKg !== null)) {
    out.push({
      id: 'plan-vs-habit', kind: 'plan', link: '#/plan',
      title: `Tomorrow's plan is ${diff < 0 ? 'lighter' : 'heavier'} than last week's cooking`,
      text: `The plan for ${tomorrow} cooks ${kg(Math.abs(diff))} ${diff < 0 ? 'less' : 'more'} than the same day last week (${diffRs < 0 ? '−' : '+'}${inr(Math.abs(diffRs))} ingredient cost). Illustrative what-if, not a measured saving.`,
      basis: `Plan = P50 × residual quantile at service level q; habit = prepared kg on the same weekday last week.`,
    });
  }
  return out;
}

export const INSIGHTS_PROVIDER = 'rule-based (offline)';
