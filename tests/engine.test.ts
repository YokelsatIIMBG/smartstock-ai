import { describe, expect, it } from 'vitest';
import { generateStore, DEMO_TODAY } from '../src/data/generate.ts';
import { buildContext } from '../src/engine/context.ts';
import { accuracy, quantile, shrink } from '../src/engine/stats.ts';
import { criticalRatio, planMeal } from '../src/engine/production.ts';
import { stockStatus, projectExpiry } from '../src/engine/reorder.ts';
import { computeAlerts } from '../src/engine/alerts.ts';
import { kpis } from '../src/engine/kpi.ts';
import { computeInsights } from '../src/engine/insights.ts';
import { classifyWasteNote } from '../src/engine/classify.ts';
import { escapeCell, parseCsv, toCsv } from '../src/shared/csv.ts';
import { addDays, isIsoDate, weekday } from '../src/shared/dates.ts';
import type { StoreData } from '../src/shared/types.ts';

const store = generateStore();
const ctx = buildContext(store);

describe('dataset generator', () => {
  it('is deterministic for a fixed seed (ignoring timestamps)', () => {
    const a = generateStore(42); const b = generateStore(42);
    expect(a.records).toEqual(b.records);
    expect(a.waste).toEqual(b.waste);
  });
  it('produces 365 days × 3 meals of history ending the day before the demo date', () => {
    expect(store.records.length).toBe(1095);
    expect(store.records.at(-1)!.date).toBe(addDays(DEMO_TODAY, -1));
    expect(store.meta.simulated).toBe(true);
  });
  it('keeps covers within enrolment', () => {
    expect(store.records.every((r) => r.actualCovers >= 0 && r.actualCovers <= r.enrolled)).toBe(true);
  });
});

describe('stats', () => {
  it('quantile interpolates', () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([5], 0.9)).toBe(5);
  });
  it('shrink pulls rare factors toward 1', () => {
    expect(shrink(2, 1, 3)).toBeCloseTo(1.25);
    expect(shrink(2, 0)).toBe(1);
    expect(shrink(0.5, 97, 3)).toBeCloseTo(0.515);
  });
  it('accuracy computes MAPE, WAPE and bias', () => {
    const a = accuracy([{ actual: 100, forecast: 110 }, { actual: 200, forecast: 180 }]);
    expect(a.mape).toBe(10);
    expect(a.wape).toBe(10);
    expect(a.bias).toBeCloseTo(-3.3, 1);
  });
});

describe('F1 forecast', () => {
  it('recovers the hidden vacation effect as a strong negative day-type factor', () => {
    expect(ctx.models.L.dayType.vacation.value).toBeLessThan(0.5);
    expect(ctx.models.L.dayType.vacation.value).toBeGreaterThan(0.25);
  });
  it('ranks paneer above lauki in the menu factor (hidden truth: 1.07 vs 0.90)', () => {
    expect(ctx.models.D.menu['DSH-PANEER'].value).toBeGreaterThan(ctx.models.D.menu['DSH-LAUKI'].value);
  });
  it('produces ordered ranges P10 <= P50 <= P90 for every point', () => {
    expect(ctx.forecast.every((f) => f.p10 <= f.p50 && f.p50 <= f.p90)).toBe(true);
  });
  it('forecasts vacation days far lower than normal days', () => {
    const vac = ctx.forecast.find((f) => f.dayType === 'vacation' && f.meal === 'L')!;
    const norm = ctx.forecast.find((f) => f.dayType === 'normal' && f.meal === 'L')!;
    expect(vac.p50).toBeLessThan(norm.p50 * 0.6);
  });
  it('beats the seasonal-naive benchmark on the hold-out (simulated data)', () => {
    const ho = ctx.holdout()!;
    expect(ho.model.n).toBe(42);
    expect(ho.model.mape).toBeLessThan(ho.naive.mape);
  });
});

describe('F2 production plan (newsvendor)', () => {
  it('critical ratio uses Cu/(Cu+Co)', () => {
    expect(criticalRatio(60, 35)).toBeCloseTo(0.632, 3);
    expect(criticalRatio(0, 0)).toBe(0.5);
  });
  it('a higher shortage cost raises planned covers', () => {
    const d = addDays(DEMO_TODAY, 1);
    const low = planMeal(ctx, d, 'L', 10, 35).plannedCovers;
    const high = planMeal(ctx, d, 'L', 200, 35).plannedCovers;
    expect(high).toBeGreaterThan(low);
  });
  it('dish kg = planned covers × take rate × portion', () => {
    const p = planMeal(ctx, addDays(DEMO_TODAY, 1), 'D');
    const rice = p.dishes.find((x) => x.dishId === 'DSH-RICE')!;
    expect(rice.plannedKg).toBeCloseTo((p.plannedCovers * 0.8 * 250) / 1000, 0);
    expect(p.habitTotalKg).not.toBeNull();
  });
});

describe('F3 reorder and expiry', () => {
  const rows = stockStatus(ctx);
  it('rounds order quantities up to pack size', () => {
    for (const r of rows) expect(r.suggestedQty % r.ingredient.packSize).toBe(0);
  });
  it('flags the low toor dal scenario as stock-out risk', () => {
    expect(rows.find((r) => r.ingredient.id === 'ING-TOOR')!.status).toBe('stockout-risk');
  });
  it('projects the oversized paneer lot to expire partly unused', () => {
    const p = projectExpiry(ctx).find((x) => x.ingredientId === 'ING-PANEER' && x.expiryDate === '2026-12-21')!;
    expect(p.projectedUnused).toBeGreaterThan(0);
  });
});

describe('F4 alerts, F5 KPIs, F6 insights', () => {
  it('raises stock-out and expiry alerts with actions', () => {
    const a = computeAlerts(ctx);
    expect(a.some((x) => x.code === 'STOCKOUT_RISK')).toBe(true);
    expect(a.some((x) => x.code === 'EXPIRY_RISK')).toBe(true);
    expect(a.every((x) => x.reason.length > 0 && x.action.length > 0)).toBe(true);
  });
  it('raises a DATA_GAP alert when yesterday is missing', () => {
    const s2: StoreData = { ...store, records: store.records.filter((r) => r.date !== addDays(DEMO_TODAY, -1)) };
    const a = computeAlerts(buildContext(s2));
    expect(a.filter((x) => x.code === 'DATA_GAP').length).toBe(3);
  });
  it('computes KPIs consistent with the records', () => {
    const k = kpis(ctx, '2026-11-01', '2026-11-30');
    expect(k.meals).toBe(90);
    expect(k.foodWastePct).toBeGreaterThan(0);
    expect(k.foodWastePct).toBeLessThan(40);
    expect(k.totalWasteRs).toBeGreaterThan(0);
  });
  it('produces insights that each state their basis', () => {
    const ins = computeInsights(ctx);
    expect(ins.length).toBeGreaterThanOrEqual(4);
    expect(ins.every((i) => i.basis.length > 10 && /\d/.test(i.text))).toBe(true);
  });
});

describe('waste reason classifier', () => {
  it('classifies notes by keyword', () => {
    expect(classifyWasteNote('Rice left over after dinner').reason).toBe('overproduction');
    expect(classifyWasteNote('Paneer smelled sour').reason).toBe('spoilage');
    expect(classifyWasteNote('food returned on plates').reason).toBe('plate');
    expect(classifyWasteNote('hmm').confidence).toBe('low');
  });
});

describe('shared utilities', () => {
  it('escapes formula injection in CSV exports', () => {
    expect(escapeCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(escapeCell(-5)).toBe('-5');
  });
  it('round-trips CSV', () => {
    const csv = toCsv([{ a: 'x, y', b: 2 }]);
    expect(parseCsv(csv).rows[0]).toEqual({ a: 'x, y', b: '2' });
  });
  it('validates ISO dates and weekdays', () => {
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(weekday('2026-12-20')).toBe(0);
  });
});
