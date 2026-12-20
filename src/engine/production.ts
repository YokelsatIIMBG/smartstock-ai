// F2: production plan via newsvendor logic (Stage 6 §A4).
// Plan covers P = P50 × Q_q(residual ratios), q = Cu / (Cu + Co).
import type { ApprovedPlan, Meal } from '../shared/types.ts';
import { MEALS } from '../shared/types.ts';
import { addDays, weekday } from '../shared/dates.ts';
import type { EngineContext } from './context.ts';
import { predict, type ForecastPoint } from './forecast.ts';
import { dishesFor, mainDishFor } from './menu.ts';
import { quantile, round } from './stats.ts';

export interface PlanDish {
  dishId: string; name: string; role: 'main' | 'fixed'; takeRate: number; portionG: number;
  plannedKg: number; habitKg: number | null; diffKg: number | null; diffRs: number | null; costPerKg: number;
}
export interface MealPlan {
  date: string; meal: Meal; mainDishId: string | null; forecast: ForecastPoint;
  q: number; quantileFactor: number; plannedCovers: number;
  dishes: PlanDish[]; ingredients: { ingredientId: string; qty: number }[];
  plannedTotalKg: number; habitTotalKg: number | null; habitDate: string | null; costPerCover: number;
  approved: ApprovedPlan | null;
}

export function criticalRatio(cu: number, co: number): number {
  return cu + co > 0 ? cu / (cu + co) : 0.5;
}

function forecastFor(ctx: EngineContext, date: string, meal: Meal): ForecastPoint {
  const hit = ctx.fcByKey.get(`${date}|${meal}`);
  if (hit) return hit;
  const c = ctx.cal.get(date);
  const main = mainDishFor(ctx.s.menu, date, meal);
  const enrolled = c?.enrolled ?? ctx.s.settings.enrolled;
  const p = predict(ctx.models[meal], enrolled, date, c?.dayType ?? 'normal', main);
  return { date, meal, dayType: c?.dayType ?? 'normal', note: c?.note ?? '', enrolled, mainDishId: main, ...p, naive: null };
}

/** Latest past record for the same weekday and meal, at least 7 days before `date` (the "habit" reference). */
function habitRecord(ctx: EngineContext, date: string, meal: Meal) {
  if (!ctx.lastRecordDate) return null;
  for (let k = 1; k <= 8; k++) {
    const d = addDays(date, -7 * k);
    if (d > ctx.lastRecordDate) continue;
    const r = ctx.recordsByKey.get(`${d}|${meal}`);
    if (r && weekday(d) === weekday(date)) return r;
  }
  return null;
}

export function planMeal(ctx: EngineContext, date: string, meal: Meal, cuOverride?: number, coOverride?: number): MealPlan {
  const { s } = ctx;
  const fc = forecastFor(ctx, date, meal);
  const q = criticalRatio(cuOverride ?? s.settings.cu, coOverride ?? s.settings.co);
  const qf = quantile(ctx.models[meal].residuals, q) || 1;
  const plannedCovers = Math.min(fc.enrolled, Math.round(fc.p50 * qf));
  const habit = habitRecord(ctx, date, meal);
  const served = dishesFor(s.dishes, fc.mainDishId, meal);
  const dishes: PlanDish[] = served.map((d) => {
    const plannedKg = round((plannedCovers * d.takeRate * d.portionG) / 1000, 1);
    let habitKg: number | null = null;
    if (habit) {
      const hd = d.role === 'main' ? habit.dishes.find((x) => x.dishId === habit.mainDishId) : habit.dishes.find((x) => x.dishId === d.id);
      habitKg = hd ? round(hd.preparedKg, 1) : null;
    }
    const costPerKg = ctx.cost.perKg.get(d.id) ?? 0;
    const diffKg = habitKg === null ? null : round(plannedKg - habitKg, 1);
    return { dishId: d.id, name: d.name, role: d.role, takeRate: d.takeRate, portionG: d.portionG, plannedKg, habitKg, diffKg, diffRs: diffKg === null ? null : Math.round(diffKg * costPerKg), costPerKg: round(costPerKg, 1) };
  });
  const ing = new Map<string, number>();
  for (const d of served) {
    for (const r of s.recipes.filter((x) => x.dishId === d.id)) {
      ing.set(r.ingredientId, (ing.get(r.ingredientId) ?? 0) + plannedCovers * d.takeRate * r.qtyPerPortion);
    }
  }
  const habitTotal = dishes.every((d) => d.habitKg !== null) ? round(dishes.reduce((a, d) => a + (d.habitKg ?? 0), 0), 1) : null;
  return {
    date, meal, mainDishId: fc.mainDishId, forecast: fc, q: round(q, 3), quantileFactor: round(qf, 3), plannedCovers,
    dishes, ingredients: [...ing].map(([ingredientId, qty]) => ({ ingredientId, qty: round(qty, 2) })),
    plannedTotalKg: round(dishes.reduce((a, d) => a + d.plannedKg, 0), 1), habitTotalKg: habitTotal, habitDate: habit?.date ?? null,
    costPerCover: round(served.reduce((a, d) => a + d.takeRate * (ctx.cost.perPortion.get(d.id) ?? 0), 0), 2),
    approved: s.plans.find((p) => p.date === date && p.meal === meal) ?? null,
  };
}

export function planDay(ctx: EngineContext, date: string, cu?: number, co?: number) {
  return MEALS.map((m) => planMeal(ctx, date, m, cu, co));
}
