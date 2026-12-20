// F3: reorder suggestions and FIFO expiry projection (Stage 6 §A4).
import type { Ingredient, StockLot } from '../shared/types.ts';
import { addDays } from '../shared/dates.ts';
import type { EngineContext } from './context.ts';
import { dishesFor } from './menu.ts';
import { round } from './stats.ts';

/** Ingredient requirement per day from forecast covers (P50 or P90), before newsvendor buffering. */
export function dailyRequirements(ctx: EngineContext, which: 'p50' | 'p90'): Map<string, Map<string, number>> {
  const out = new Map<string, Map<string, number>>();
  for (const f of ctx.forecast) {
    const day = out.get(f.date) ?? new Map<string, number>();
    for (const d of dishesFor(ctx.s.dishes, f.mainDishId, f.meal)) {
      for (const r of ctx.s.recipes) {
        if (r.dishId !== d.id) continue;
        day.set(r.ingredientId, (day.get(r.ingredientId) ?? 0) + f[which] * d.takeRate * r.qtyPerPortion);
      }
    }
    out.set(f.date, day);
  }
  return out;
}

const usable = (l: StockLot, today: string) => l.qty > 0 && l.expiryDate >= today;

export interface LotProjection { lotId: string; ingredientId: string; qty: number; expiryDate: string; projectedUnused: number; valueAtRisk: number }

/** Simulate FIFO-by-expiry consumption of forecast P50 demand; report quantities left when each lot expires. */
export function projectExpiry(ctx: EngineContext, req50 = dailyRequirements(ctx, 'p50')): LotProjection[] {
  const res: LotProjection[] = [];
  const byIng = new Map<string, StockLot[]>();
  for (const l of ctx.s.lots.filter((x) => usable(x, ctx.today))) byIng.set(l.ingredientId, [...(byIng.get(l.ingredientId) ?? []), { ...l }]);
  const lastFc = ctx.forecast.length ? ctx.forecast[ctx.forecast.length - 1].date : ctx.today;
  for (const [ingId, lots] of byIng) {
    lots.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    const orig = new Map(lots.map((l) => [l.id, l.qty]));
    const unused = new Map<string, number>();
    const horizonEnd = lots[lots.length - 1].expiryDate < lastFc ? lots[lots.length - 1].expiryDate : lastFc;
    for (let d = ctx.today; d <= horizonEnd; d = addDays(d, 1)) {
      let need = req50.get(d)?.get(ingId) ?? 0;
      for (const l of lots) {
        if (need <= 0) break;
        if (l.expiryDate < d || l.qty <= 0) continue;
        const take = Math.min(l.qty, need);
        l.qty -= take; need -= take;
      }
      for (const l of lots) if (l.expiryDate === d && l.qty > 0.0001 && !unused.has(l.id)) unused.set(l.id, l.qty);
    }
    for (const l of lots) {
      const u = unused.get(l.id) ?? 0;
      res.push({ lotId: l.id, ingredientId: ingId, qty: orig.get(l.id) ?? 0, expiryDate: l.expiryDate, projectedUnused: round(u, 2), valueAtRisk: Math.round(u * l.costPerUnit) });
    }
  }
  return res;
}

export interface StockRow {
  ingredient: Ingredient; onHand: number; onOrder: number; avgDaily: number; daysOfCover: number | null;
  nearestExpiry: string | null; needLeadTime: number; need: number; safetyStock: number; suggestedQty: number;
  status: 'ok' | 'reorder' | 'stockout-risk' | 'expiry-risk';
  expiryValueAtRisk: number;
}

export function stockStatus(ctx: EngineContext): StockRow[] {
  const { s, today } = ctx;
  const req50 = dailyRequirements(ctx, 'p50');
  const req90 = dailyRequirements(ctx, 'p90');
  const proj = projectExpiry(ctx, req50);
  const sumReq = (req: Map<string, Map<string, number>>, id: string, from: string, days: number) => {
    let t = 0;
    for (let i = 0; i < days; i++) t += req.get(addDays(from, i))?.get(id) ?? 0;
    return t;
  };
  return s.ingredients.map((ing) => {
    const lots = s.lots.filter((l) => l.ingredientId === ing.id && usable(l, today));
    const onHand = lots.reduce((a, l) => a + l.qty, 0);
    const onOrder = s.pos.filter((p) => p.status === 'approved' || p.status === 'sent')
      .flatMap((p) => p.lines).filter((l) => l.ingredientId === ing.id).reduce((a, l) => a + l.qty, 0);
    const L = ing.leadTimeDays;
    const R = s.settings.reviewPeriodDays;
    const avgDaily = sumReq(req50, ing.id, today, 7) / 7;
    const needLeadTime = sumReq(req50, ing.id, today, L);
    const need = sumReq(req50, ing.id, today, L + R);
    const safetyStock = Math.max(0, sumReq(req90, ing.id, today, L) - needLeadTime);
    const raw = Math.max(0, need + safetyStock - onHand - onOrder);
    const suggestedQty = raw > 0 ? Math.ceil(raw / ing.packSize) * ing.packSize : 0;
    const risk = proj.filter((p) => p.ingredientId === ing.id).reduce((a, p) => a + p.valueAtRisk, 0);
    let status: StockRow['status'] = 'ok';
    if (suggestedQty > 0) status = 'reorder';
    if (risk > 0) status = 'expiry-risk';
    if (onHand + onOrder < needLeadTime) status = 'stockout-risk';
    return {
      ingredient: ing, onHand: round(onHand, 2), onOrder: round(onOrder, 2), avgDaily: round(avgDaily, 2),
      daysOfCover: avgDaily > 0 ? round(onHand / avgDaily, 1) : null,
      nearestExpiry: lots.length ? lots.map((l) => l.expiryDate).sort()[0] : null,
      needLeadTime: round(needLeadTime, 2), need: round(need, 2), safetyStock: round(safetyStock, 2), suggestedQty, status, expiryValueAtRisk: risk,
    };
  });
}
