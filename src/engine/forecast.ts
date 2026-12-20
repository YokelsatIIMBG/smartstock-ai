// F1: covers forecast, explainable multiplicative baseline (Stage 6 §A4).
//   F = Enrolled × BaseRate(meal) × DOW(meal, weekday) × DayType(meal, type) × Menu(meal, main dish) × Trend(meal)
// Range = empirical P10/P90 of training residual ratios (actual / fitted). Benchmark = seasonal naive.
import type { CalendarDay, DayType, Meal, MealRecord, MenuSlot } from '../shared/types.ts';
import { DAY_TYPES, MEALS } from '../shared/types.ts';
import { addDays, weekday } from '../shared/dates.ts';
import { accuracy, mean, quantile, round, shrink, type Accuracy } from './stats.ts';
import { mainDishFor } from './menu.ts';

export interface Factor { value: number; n: number }
export interface MealModel {
  meal: Meal;
  origin: string;
  windowDays: number;
  baseRate: number;
  baseN: number;
  dow: Factor[];
  dayType: Record<DayType, Factor>;
  menu: Record<string, Factor>;
  trend: Factor;
  residuals: number[];
}

export interface ForecastPoint {
  date: string; meal: Meal; dayType: DayType; note: string; enrolled: number; mainDishId: string | null;
  p10: number; p50: number; p90: number; naive: number | null;
  factors: { baseRate: number; dow: number; dayType: number; menu: number; trend: number };
}

type CalMap = Map<string, CalendarDay>;
const dt = (cal: CalMap, d: string): DayType => cal.get(d)?.dayType ?? 'normal';

export function fitMeal(records: MealRecord[], cal: CalMap, meal: Meal, origin: string, windowDays: number): MealModel {
  const all = records.filter((r) => r.meal === meal && r.date < origin && r.enrolled > 0 && r.date >= addDays(origin, -365));
  const win = all.filter((r) => r.date >= addDays(origin, -windowDays));
  const rate = (r: MealRecord) => r.actualCovers / r.enrolled;

  const normalWin = win.filter((r) => dt(cal, r.date) === 'normal');
  const baseSrc = normalWin.length >= 7 ? normalWin : all.filter((r) => dt(cal, r.date) === 'normal');
  const baseRate = mean(baseSrc.map(rate)) || mean(all.map(rate)) || 0.8;

  const dow: Factor[] = [];
  for (let wd = 0; wd < 7; wd++) {
    const xs = baseSrc.filter((r) => weekday(r.date) === wd).map((r) => rate(r) / baseRate);
    dow.push({ value: shrink(mean(xs), xs.length), n: xs.length });
  }

  // Day types and menu effects are rare events, so they are estimated over all history (up to 365 days).
  const dayType = {} as Record<DayType, Factor>;
  for (const t of DAY_TYPES) {
    if (t === 'normal') { dayType[t] = { value: 1, n: 0 }; continue; }
    const xs = all.filter((r) => dt(cal, r.date) === t).map((r) => rate(r) / (baseRate * dow[weekday(r.date)].value));
    dayType[t] = { value: shrink(mean(xs), xs.length), n: xs.length };
  }

  const byMain = new Map<string, number[]>();
  for (const r of all) {
    const x = rate(r) / (baseRate * dow[weekday(r.date)].value * dayType[dt(cal, r.date)].value);
    byMain.set(r.mainDishId, [...(byMain.get(r.mainDishId) ?? []), x]);
  }
  const menu: Record<string, Factor> = {};
  for (const [k, xs] of byMain) menu[k] = { value: shrink(mean(xs), xs.length), n: xs.length };
  // Normalise menu factors to a weighted mean of 1 so they describe relative popularity only.
  const totN = Object.values(menu).reduce((a, f) => a + f.n, 0);
  const wMean = totN ? Object.values(menu).reduce((a, f) => a + f.value * f.n, 0) / totN : 1;
  for (const k of Object.keys(menu)) menu[k] = { value: menu[k].value / wMean, n: menu[k].n };

  const partial = (r: MealRecord) => baseRate * dow[weekday(r.date)].value * dayType[dt(cal, r.date)].value * (menu[r.mainDishId]?.value ?? 1);
  const last14 = win.filter((r) => r.date >= addDays(origin, -14));
  const tr = last14.map((r) => rate(r) / partial(r));
  const trendRaw = Math.min(1.1, Math.max(0.9, mean(tr)));
  const trend = { value: shrink(trendRaw, tr.length), n: tr.length };

  const residuals = win.map((r) => r.actualCovers / (r.enrolled * partial(r) * trend.value)).filter(Number.isFinite);

  return { meal, origin, windowDays, baseRate, baseN: baseSrc.length, dow, dayType, menu, trend, residuals };
}

export function predict(m: MealModel, enrolled: number, date: string, dayType: DayType, mainDishId: string | null) {
  const f = {
    baseRate: m.baseRate,
    dow: m.dow[weekday(date)].value,
    dayType: m.dayType[dayType].value,
    menu: mainDishId ? m.menu[mainDishId]?.value ?? 1 : 1,
    trend: m.trend.value,
  };
  const point = enrolled * f.baseRate * f.dow * f.dayType * f.menu * f.trend;
  const cap = (x: number) => Math.max(0, Math.min(enrolled, Math.round(x)));
  return {
    p50: cap(point),
    p10: cap(point * (quantile(m.residuals, 0.1) || 1)),
    p90: cap(point * (quantile(m.residuals, 0.9) || 1)),
    factors: f,
  };
}

/** Seasonal naive: actual covers on the same weekday in the latest week before `origin`. */
export function seasonalNaive(byKey: Map<string, MealRecord>, date: string, meal: Meal, origin: string): number | null {
  for (let k = 1; k <= 8; k++) {
    const d = addDays(date, -7 * k);
    if (d < origin) return byKey.get(`${d}|${meal}`)?.actualCovers ?? null;
  }
  return null;
}

export function fitAll(records: MealRecord[], cal: CalMap, origin: string, windowDays: number): Record<Meal, MealModel> {
  return Object.fromEntries(MEALS.map((m) => [m, fitMeal(records, cal, m, origin, windowDays)])) as Record<Meal, MealModel>;
}

export function forecastRange(args: {
  records: MealRecord[]; calendar: CalendarDay[]; menu: MenuSlot[]; defaultEnrolled: number;
  origin: string; days: number; windowDays: number; models?: Record<Meal, MealModel>;
}): ForecastPoint[] {
  const cal = new Map(args.calendar.map((c) => [c.date, c]));
  const models = args.models ?? fitAll(args.records, cal, args.origin, args.windowDays);
  const byKey = new Map(args.records.map((r) => [`${r.date}|${r.meal}`, r]));
  const out: ForecastPoint[] = [];
  for (let i = 0; i < args.days; i++) {
    const date = addDays(args.origin, i);
    const c = cal.get(date);
    const dayType = c?.dayType ?? 'normal';
    const enrolled = c?.enrolled ?? args.defaultEnrolled;
    for (const meal of MEALS) {
      const main = mainDishFor(args.menu, date, meal);
      const p = predict(models[meal], enrolled, date, dayType, main);
      out.push({ date, meal, dayType, note: c?.note ?? '', enrolled, mainDishId: main, ...p, naive: seasonalNaive(byKey, date, meal, args.origin) });
    }
  }
  return out;
}

export interface HoldoutResult {
  from: string; to: string;
  model: Accuracy; naive: Accuracy;
  byMeal: Record<Meal, { model: Accuracy; naive: Accuracy }>;
  rows: { date: string; meal: Meal; actual: number; forecast: number; naive: number | null }[];
}

/** Hold-out evaluation: fit on data before the last `holdDays` days, forecast them, compare with actuals. */
export function holdout(records: MealRecord[], calendar: CalendarDay[], windowDays: number, holdDays = 14): HoldoutResult | null {
  if (!records.length) return null;
  const last = records.reduce((a, r) => (r.date > a ? r.date : a), records[0].date);
  const origin = addDays(last, -(holdDays - 1));
  const cal = new Map(calendar.map((c) => [c.date, c]));
  const models = fitAll(records, cal, origin, windowDays);
  const byKey = new Map(records.map((r) => [`${r.date}|${r.meal}`, r]));
  const rows = records
    .filter((r) => r.date >= origin)
    .sort((a, b) => (a.date + a.meal).localeCompare(b.date + b.meal))
    .map((r) => ({
      date: r.date, meal: r.meal, actual: r.actualCovers,
      forecast: predict(models[r.meal], r.enrolled, r.date, dt(cal, r.date), r.mainDishId).p50,
      naive: seasonalNaive(byKey, r.date, r.meal, origin),
    }));
  const acc = (rs: typeof rows) => ({
    model: accuracy(rs.map((r) => ({ actual: r.actual, forecast: r.forecast }))),
    naive: accuracy(rs.filter((r) => r.naive !== null).map((r) => ({ actual: r.actual, forecast: r.naive as number }))),
  });
  const all = acc(rows);
  return {
    from: origin, to: last, model: all.model, naive: all.naive,
    byMeal: Object.fromEntries(MEALS.map((m) => [m, acc(rows.filter((r) => r.meal === m))])) as HoldoutResult['byMeal'],
    rows,
  };
}

export function describeModel(m: MealModel) {
  return {
    meal: m.meal, origin: m.origin, windowDays: m.windowDays,
    baseRate: round(m.baseRate, 3), baseN: m.baseN,
    dow: m.dow.map((f) => ({ value: round(f.value, 3), n: f.n })),
    dayType: Object.fromEntries(Object.entries(m.dayType).map(([k, f]) => [k, { value: round(f.value, 3), n: f.n }])),
    menu: Object.fromEntries(Object.entries(m.menu).map(([k, f]) => [k, { value: round(f.value, 3), n: f.n }])),
    trend: { value: round(m.trend.value, 3), n: m.trend.n },
    residualP10: round(quantile(m.residuals, 0.1), 3), residualP90: round(quantile(m.residuals, 0.9), 3),
  };
}
