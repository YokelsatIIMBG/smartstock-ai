// F4: rule-based alerts, each with a reason and a suggested action (Stage 6 §A4).
import { MEAL_NAMES, MEALS } from '../shared/types.ts';
import { addDays, WEEKDAY_NAMES, weekday } from '../shared/dates.ts';
import type { EngineContext } from './context.ts';
import { projectExpiry, stockStatus, type StockRow } from './reorder.ts';
import { median, round } from './stats.ts';

export type Severity = 'high' | 'medium' | 'info';
export interface Alert {
  id: string; code: 'STOCKOUT_RISK' | 'EXPIRY_RISK' | 'DEMAND_SPIKE' | 'WASTE_ANOMALY' | 'DATA_GAP' | 'PO_PENDING';
  severity: Severity; title: string; reason: string; action: string; link: string; date: string; acknowledged: boolean;
}

const SEV_ORDER: Record<Severity, number> = { high: 0, medium: 1, info: 2 };
const fmt = (x: number) => x.toLocaleString('en-IN', { maximumFractionDigits: 1 });

export function computeAlerts(ctx: EngineContext, stock: StockRow[] = stockStatus(ctx)): Alert[] {
  const { s, today } = ctx;
  const out: Omit<Alert, 'acknowledged'>[] = [];
  const ingName = (id: string) => s.ingredients.find((i) => i.id === id)?.name ?? id;

  for (const r of stock.filter((x) => x.status === 'stockout-risk')) {
    out.push({
      id: `STOCKOUT_RISK|${r.ingredient.id}|${today}`, code: 'STOCKOUT_RISK', severity: 'high', date: today,
      title: `${r.ingredient.name}: stock-out risk`,
      reason: `On hand ${fmt(r.onHand)} ${r.ingredient.unit} + on order ${fmt(r.onOrder)} is below the ${r.ingredient.leadTimeDays}-day lead-time requirement of ${fmt(r.needLeadTime)} ${r.ingredient.unit}.`,
      action: `Order ${fmt(r.suggestedQty)} ${r.ingredient.unit} now (pack size ${r.ingredient.packSize}).`, link: '#/inventory',
    });
  }

  for (const p of projectExpiry(ctx).filter((x) => x.projectedUnused > 0)) {
    const ing = s.ingredients.find((i) => i.id === p.ingredientId);
    const soon = p.expiryDate <= addDays(today, 2);
    const material = p.valueAtRisk >= 1000; // ₹1,000+ at risk
    const severity: Severity = soon && material ? 'high' : soon || material ? 'medium' : 'info';
    out.push({
      id: `EXPIRY_RISK|${p.lotId}|${p.expiryDate}`, code: 'EXPIRY_RISK', severity, date: today,
      title: `${ingName(p.ingredientId)}: lot ${p.lotId} may expire unused`,
      reason: `Forecast use before ${p.expiryDate} leaves about ${fmt(p.projectedUnused)} ${ing?.unit ?? ''} (₹${fmt(p.valueAtRisk)}) unused.`,
      action: 'Use it first in the next menu, move it to a dish that needs it, or arrange a surplus food donation (FSSAI IFSA partner) before expiry.', link: '#/inventory',
    });
  }

  // Calendar and menu-driven changes over the next 7 days vs the same weekday last week (one alert per day).
  const thr = s.settings.spikeThresholdPct;
  const spikeDays = new Map<string, typeof ctx.forecast>();
  for (const f of ctx.forecast.filter((x) => x.date > today && x.date <= addDays(today, 7))) {
    if (f.naive === null || f.naive <= 0) continue;
    if (Math.abs(((f.p50 - f.naive) / f.naive) * 100) < thr) continue;
    spikeDays.set(f.date, [...(spikeDays.get(f.date) ?? []), f]);
  }
  for (const [date, fs] of spikeDays) {
    const fc = fs.reduce((a, f) => a + f.p50, 0);
    const nv = fs.reduce((a, f) => a + (f.naive ?? 0), 0);
    const pct = ((fc - nv) / nv) * 100;
    const f0 = fs[0];
    out.push({
      id: `DEMAND_SPIKE|${date}`, code: 'DEMAND_SPIKE', severity: 'info', date,
      title: `${WEEKDAY_NAMES[weekday(date)]} ${date}: ${pct > 0 ? '+' : ''}${round(pct, 0)}% covers vs same day last week`,
      reason: `${fs.map((f) => `${MEAL_NAMES[f.meal]} ${fmt(f.p50)} (last week ${fmt(f.naive ?? 0)})`).join('; ')}. Calendar: ${f0.dayType}${f0.note ? ` (${f0.note})` : ''}.`,
      action: pct < 0 ? 'Reduce perishable orders and cooking quantities for these meals.' : 'Check stock and staffing for the higher headcount.', link: '#/forecast',
    });
  }

  // Waste anomaly: leftover % per dish on the last recorded day vs the median for the same dish,
  // weekday and meal over the previous 4 weeks (like-for-like). One alert per meal.
  const last = ctx.lastRecordDate;
  if (last) {
    const leftBy = new Map<string, number>();
    for (const w of s.waste) if (w.reason === 'overproduction' && w.dishId && w.date >= addDays(last, -28)) leftBy.set(`${w.date}|${w.meal}|${w.dishId}`, (leftBy.get(`${w.date}|${w.meal}|${w.dishId}`) ?? 0) + w.kg);
    const hist = new Map<string, number[]>();
    const lastWd = weekday(last);
    for (const r of s.records.filter((x) => x.date >= addDays(last, -28) && x.date < last && weekday(x.date) === lastWd)) {
      for (const d of r.dishes) {
        if (d.preparedKg <= 0) continue;
        const k = `${r.meal}|${d.dishId}`;
        hist.set(k, [...(hist.get(k) ?? []), (leftBy.get(`${r.date}|${r.meal}|${d.dishId}`) ?? 0) / d.preparedKg]);
      }
    }
    for (const r of s.records.filter((x) => x.date === last)) {
      const flagged: string[] = [];
      for (const d of r.dishes) {
        if (d.preparedKg <= 0) continue;
        const pct = (leftBy.get(`${r.date}|${r.meal}|${d.dishId}`) ?? 0) / d.preparedKg;
        const h = hist.get(`${r.meal}|${d.dishId}`) ?? [];
        if (h.length < 2) continue;
        const med = Math.max(median(h), 0.02);
        if (pct > s.settings.wasteAnomalyMultiplier * med) {
          flagged.push(`${s.dishes.find((x) => x.id === d.dishId)?.name ?? d.dishId} ${round(pct * 100, 0)}% (usual ${round(med * 100, 0)}%)`);
        }
      }
      if (flagged.length) {
        out.push({
          id: `WASTE_ANOMALY|${r.date}|${r.meal}`, code: 'WASTE_ANOMALY', severity: 'medium', date: r.date,
          title: `${MEAL_NAMES[r.meal]} ${r.date}: unusually high leftovers (${flagged.length} dish${flagged.length > 1 ? 'es' : ''})`,
          reason: `Leftover share of prepared quantity vs the same weekday's median over the previous 4 weeks: ${flagged.join('; ')}.`,
          action: 'Check the cause (taste, timing, portion, headcount) and record it in the waste log note.', link: '#/waste',
        });
      }
    }
  }

  const y = addDays(today, -1);
  for (const meal of MEALS) {
    if (!ctx.recordsByKey.has(`${y}|${meal}`)) {
      out.push({
        id: `DATA_GAP|${y}|${meal}`, code: 'DATA_GAP', severity: 'medium', date: y,
        title: `Missing record: ${MEAL_NAMES[meal].toLowerCase()} on ${y}`,
        reason: 'Actual covers and cooked quantities were not recorded. Forecasts learn from these records.',
        action: 'Enter the record in Data → Daily records.', link: '#/data/records',
      });
    }
  }

  for (const p of s.pos.filter((x) => x.status === 'draft')) {
    const sup = s.suppliers.find((x) => x.id === p.supplierId);
    out.push({
      id: `PO_PENDING|${p.id}`, code: 'PO_PENDING', severity: 'medium', date: p.createdDate,
      title: `${p.id} for ${sup?.name ?? p.supplierId} awaits approval`,
      reason: `Draft purchase order with ${p.lines.length} line(s). Supplier cut-off ${sup?.cutoffTime ?? '—'}.`,
      action: 'A manager should approve or cancel it before the cut-off.', link: '#/inventory',
    });
  }

  const acks = new Set(s.acks);
  return out.map((a) => ({ ...a, acknowledged: acks.has(a.id) }))
    .sort((a, b) => Number(a.acknowledged) - Number(b.acknowledged) || SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.date.localeCompare(b.date));
}
