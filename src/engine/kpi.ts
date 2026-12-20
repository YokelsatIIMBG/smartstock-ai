// F5: KPIs over a date range (Stage 6 §A4). Waste is valued at ingredient cost.
import type { Meal, WasteEntry, WasteReason } from '../shared/types.ts';
import { MEALS, WASTE_REASONS } from '../shared/types.ts';
import { addDays, dateRange, daysBetween, weekday } from '../shared/dates.ts';
import type { EngineContext } from './context.ts';
import { round } from './stats.ts';

export interface KpiSet {
  from: string; to: string; days: number; meals: number;
  covers: number; preparedKg: number; foodCostRs: number;
  wasteKg: Record<WasteReason, number>; wasteRs: Record<WasteReason, number>;
  totalWasteKg: number; totalWasteRs: number; foodWastePct: number; servingWasteGPerCover: number;
  foodCostPerCover: number; stockoutMeals: number; loggedMealsPct: number;
}

export function wasteValue(ctx: EngineContext, w: WasteEntry, avgCostPerKg: number): number {
  if (w.ingredientId) return w.kg * (ctx.s.ingredients.find((i) => i.id === w.ingredientId)?.costPerUnit ?? 0);
  if (w.dishId) return w.kg * (ctx.cost.perKg.get(w.dishId) ?? avgCostPerKg);
  return w.kg * avgCostPerKg;
}

export function kpis(ctx: EngineContext, from: string, to: string): KpiSet {
  const recs = ctx.s.records.filter((r) => r.date >= from && r.date <= to);
  const covers = recs.reduce((a, r) => a + r.actualCovers, 0);
  let preparedKg = 0;
  let foodCostRs = 0;
  for (const r of recs) for (const d of r.dishes) { preparedKg += d.preparedKg; foodCostRs += d.preparedKg * (ctx.cost.perKg.get(d.dishId) ?? 0); }
  const avgCostPerKg = preparedKg > 0 ? foodCostRs / preparedKg : 0;
  const wasteKg = Object.fromEntries(WASTE_REASONS.map((r) => [r, 0])) as Record<WasteReason, number>;
  const wasteRs = Object.fromEntries(WASTE_REASONS.map((r) => [r, 0])) as Record<WasteReason, number>;
  const ws = ctx.s.waste.filter((w) => w.date >= from && w.date <= to);
  for (const w of ws) {
    wasteKg[w.reason] += w.kg;
    wasteRs[w.reason] += wasteValue(ctx, w, avgCostPerKg);
  }
  const foodWaste = wasteKg.overproduction + wasteKg.plate + wasteKg.prep + wasteKg.other;
  const days = daysBetween(from, to) + 1;
  const expectedMeals = days * MEALS.length;
  for (const k of WASTE_REASONS) { wasteKg[k] = round(wasteKg[k], 1); wasteRs[k] = Math.round(wasteRs[k]); }
  return {
    from, to, days, meals: recs.length, covers, preparedKg: round(preparedKg, 1), foodCostRs: Math.round(foodCostRs),
    wasteKg, wasteRs,
    totalWasteKg: round(WASTE_REASONS.reduce((a, k) => a + wasteKg[k], 0), 1),
    totalWasteRs: WASTE_REASONS.reduce((a, k) => a + wasteRs[k], 0),
    foodWastePct: preparedKg > 0 ? round((foodWaste / preparedKg) * 100, 1) : 0,
    servingWasteGPerCover: covers > 0 ? round((wasteKg.overproduction / covers) * 1000, 0) : 0,
    foodCostPerCover: covers > 0 ? round(foodCostRs / covers, 1) : 0,
    stockoutMeals: recs.filter((r) => r.shortfallCovers > 0).length,
    loggedMealsPct: expectedMeals ? round((recs.length / expectedMeals) * 100, 0) : 0,
  };
}

export function dailySeries(ctx: EngineContext, from: string, to: string) {
  const byDate = new Map(dateRange(from, to).map((d) => [d, { date: d, covers: 0, preparedKg: 0, leftoverKg: 0, plateKg: 0, spoilageKg: 0 }]));
  for (const r of ctx.s.records) {
    const x = byDate.get(r.date);
    if (!x) continue;
    x.covers += r.actualCovers;
    x.preparedKg += r.dishes.reduce((a, d) => a + d.preparedKg, 0);
  }
  for (const w of ctx.s.waste) {
    const x = byDate.get(w.date);
    if (!x) continue;
    if (w.reason === 'plate') x.plateKg += w.kg;
    else if (w.reason === 'spoilage') x.spoilageKg += w.kg;
    else x.leftoverKg += w.kg;
  }
  return [...byDate.values()].map((x) => ({
    ...x, preparedKg: round(x.preparedKg, 1), leftoverKg: round(x.leftoverKg, 1), plateKg: round(x.plateKg, 1), spoilageKg: round(x.spoilageKg, 1),
    leftoverPct: x.preparedKg > 0 ? round((x.leftoverKg / x.preparedKg) * 100, 1) : null,
  }));
}

export function wasteByDish(ctx: EngineContext, from: string, to: string) {
  const m = new Map<string, { dishId: string; name: string; kg: number; rs: number; preparedKg: number }>();
  for (const d of ctx.s.dishes) m.set(d.id, { dishId: d.id, name: d.name, kg: 0, rs: 0, preparedKg: 0 });
  for (const r of ctx.s.records) {
    if (r.date < from || r.date > to) continue;
    for (const d of r.dishes) { const x = m.get(d.dishId); if (x) x.preparedKg += d.preparedKg; }
  }
  for (const w of ctx.s.waste) {
    if (w.date < from || w.date > to || !w.dishId || w.reason === 'plate') continue;
    const x = m.get(w.dishId);
    if (!x) continue;
    x.kg += w.kg;
    x.rs += w.kg * (ctx.cost.perKg.get(w.dishId) ?? 0);
  }
  return [...m.values()].filter((x) => x.preparedKg > 0 || x.kg > 0)
    .map((x) => ({ ...x, kg: round(x.kg, 1), rs: Math.round(x.rs), preparedKg: round(x.preparedKg, 1), pct: x.preparedKg > 0 ? round((x.kg / x.preparedKg) * 100, 1) : 0 }))
    .sort((a, b) => b.rs - a.rs);
}

/** Leftover % of prepared food by weekday × meal, averaged over the range. */
export function wasteByWeekdayMeal(ctx: EngineContext, from: string, to: string) {
  const acc = new Map<string, { prepared: number; left: number; n: number }>();
  const leftBy = new Map<string, number>();
  for (const w of ctx.s.waste) {
    if (w.date < from || w.date > to || w.reason !== 'overproduction') continue;
    leftBy.set(`${w.date}|${w.meal}`, (leftBy.get(`${w.date}|${w.meal}`) ?? 0) + w.kg);
  }
  for (const r of ctx.s.records) {
    if (r.date < from || r.date > to) continue;
    const k = `${weekday(r.date)}|${r.meal}`;
    const x = acc.get(k) ?? { prepared: 0, left: 0, n: 0 };
    x.prepared += r.dishes.reduce((a, d) => a + d.preparedKg, 0);
    x.left += leftBy.get(`${r.date}|${r.meal}`) ?? 0;
    x.n += 1;
    acc.set(k, x);
  }
  const out: { weekday: number; meal: Meal; leftoverPct: number; avgLeftoverKg: number; n: number }[] = [];
  for (let wd = 0; wd < 7; wd++) for (const meal of MEALS) {
    const x = acc.get(`${wd}|${meal}`);
    if (x) out.push({ weekday: wd, meal, leftoverPct: x.prepared > 0 ? round((x.left / x.prepared) * 100, 1) : 0, avgLeftoverKg: round(x.left / x.n, 1), n: x.n });
  }
  return out;
}

export function periodBefore(from: string, to: string) {
  const len = daysBetween(from, to) + 1;
  return { from: addDays(from, -len), to: addDays(from, -1) };
}
