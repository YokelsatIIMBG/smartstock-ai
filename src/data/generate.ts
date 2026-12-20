// Deterministic generator for the SIMULATED SmartStock AI demo dataset.
// Parameters follow Stage 4 §3.1 (1,200 enrolled diners, 3 meals, ~82% average attendance).
// The "true" demand effects below are invented for simulation; the forecasting engine never
// reads them: it must re-estimate them from the generated history, as it would with real data.
import type { CalendarDay, DayType, Meal, MealRecord, PurchaseOrder, StockLot, StoreData, WasteEntry } from '../shared/types.ts';
import { MEALS } from '../shared/types.ts';
import { addDays, dateRange, weekday } from '../shared/dates.ts';
import { DISHES, INGREDIENTS, MENU, RECIPES, SUPPLIERS } from './master.ts';
import { dishesFor, mainDishFor } from '../engine/menu.ts';

export const DEMO_TODAY = '2026-12-20';
export const HISTORY_START = '2025-12-20';
export const CALENDAR_END = '2027-01-31';
export const DEFAULT_SEED = 20261220;

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rng: () => number): number {
  const u = Math.max(rng(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng());
}

const round = (x: number, dp = 2) => Math.round(x * 10 ** dp) / 10 ** dp;

// ---- Illustrative academic calendar (simulated) ----
function inRange(d: string, a: string, b: string) { return d >= a && d <= b; }

export function buildCalendar(from: string, to: string, enrolled: number): CalendarDay[] {
  const holidays: Record<string, string> = {
    '2025-12-25': 'Public holiday (illustrative)', '2026-01-26': 'Republic Day', '2026-03-04': 'Festival holiday (illustrative)',
    '2026-08-15': 'Independence Day', '2026-10-02': 'Gandhi Jayanti', '2026-11-09': 'Festival holiday (illustrative)',
    '2026-12-25': 'Public holiday (illustrative)', '2027-01-26': 'Republic Day',
  };
  const vac: [string, string][] = [['2025-12-24', '2026-01-03'], ['2026-05-09', '2026-07-26'], ['2026-12-24', '2027-01-03']];
  const exams: [string, string, string][] = [
    ['2026-03-02', '2026-03-07', 'Mid-semester exams'], ['2026-04-24', '2026-05-08', 'End-semester exams'],
    ['2026-09-21', '2026-09-26', 'Mid-semester exams'], ['2026-12-07', '2026-12-18', 'End-semester exams'],
  ];
  const events: [string, string, string][] = [
    ['2026-02-13', '2026-02-15', 'Annual cultural fest (guests)'], ['2026-08-29', '2026-08-29', 'Convocation (guests)'],
    ['2026-10-24', '2026-10-25', 'Sports meet (guests)'],
  ];
  return dateRange(from, to).map((date) => {
    let dayType: DayType = 'normal';
    let note = '';
    const ex = exams.find(([a, b]) => inRange(date, a, b));
    const ev = events.find(([a, b]) => inRange(date, a, b));
    if (ex) { dayType = 'exam'; note = ex[2]; }
    if (ev) { dayType = 'event'; note = ev[2]; }
    if (holidays[date]) { dayType = 'holiday'; note = holidays[date]; }
    // A holiday inside a vacation stays a vacation day: most diners are already away.
    if (vac.some(([a, b]) => inRange(date, a, b))) { note = holidays[date] ? `Vacation (illustrative); ${holidays[date]}` : 'Vacation (illustrative)'; dayType = 'vacation'; }
    return { id: `CAL-${date}`, date, dayType, enrolled, note };
  });
}

// ---- "True" generating process (hidden from the engine) ----
const BASE: Record<Meal, number> = { B: 0.7, L: 0.86, D: 0.9 };
const DOW: Record<Meal, number[]> = {
  B: [0.78, 1, 1, 1, 1, 1, 0.9], L: [0.85, 1, 1, 1, 1, 0.98, 0.9], D: [0.92, 1, 1, 1, 1, 0.86, 0.9],
};
const DT: Record<DayType, Record<Meal, number>> = {
  normal: { B: 1, L: 1, D: 1 }, exam: { B: 1.06, L: 1.03, D: 1.05 }, holiday: { B: 0.62, L: 0.72, D: 0.78 },
  event: { B: 1.0, L: 1.12, D: 1.15 }, vacation: { B: 0.33, L: 0.36, D: 0.38 },
};
const MENU_FX: Record<string, number> = {
  'DSH-PANEER': 1.07, 'DSH-CHOLE': 1.05, 'DSH-PARATHA': 1.06, 'DSH-POHA': 0.97,
  'DSH-MIXVEG': 0.94, 'DSH-LAUKI': 0.9, 'DSH-ALOOGOBI': 1.0,
};
// As-is "habit" rule used to simulate how much the kitchen cooked before SmartStock:
// a standard quantity per meal, crudely adjusted for known holidays/vacations, ignoring weekday and menu.
const HABIT_DT: Record<DayType, number> = { normal: 1, exam: 1, holiday: 0.8, event: 1.08, vacation: 0.42 };
const HABIT_MARGIN = 1.08;

export function generateStore(seed = DEFAULT_SEED): StoreData {
  const rng = mulberry32(seed);
  const enrolled = 1200;
  const calendar = buildCalendar(HISTORY_START, CALENDAR_END, enrolled);
  const calMap = new Map(calendar.map((c) => [c.date, c]));
  const histEnd = addDays(DEMO_TODAY, -1);
  const histDays = dateRange(HISTORY_START, histEnd);
  const records: MealRecord[] = [];
  const waste: WasteEntry[] = [];
  let rid = 0;
  let wid = 0;
  const perishables = INGREDIENTS.filter((i) => i.shelfLifeDays <= 7);

  histDays.forEach((date, t) => {
    const cal = calMap.get(date)!;
    const wd = weekday(date);
    for (const meal of MEALS) {
      const main = mainDishFor(MENU, date, meal)!;
      const trend = 1 + 0.03 * (t / 365);
      const rate = BASE[meal] * DOW[meal][wd] * DT[cal.dayType][meal] * (MENU_FX[main] ?? 1) * trend;
      const actual = Math.min(cal.enrolled, Math.max(0, Math.round(cal.enrolled * rate * Math.exp(0.045 * normal(rng)))));
      const cooked = Math.round(cal.enrolled * BASE[meal] * HABIT_MARGIN * HABIT_DT[cal.dayType] * (1 + 0.03 * normal(rng)));
      const dishes = dishesFor(DISHES, main, meal);
      const lines = dishes.map((d) => {
        const prepared = cooked * d.takeRate * (d.portionG / 1000) * (1 + 0.02 * normal(rng));
        const consumed = actual * d.takeRate * (1 + 0.04 * normal(rng)) * (d.portionG / 1000);
        const left = Math.max(0, prepared - consumed);
        if (left > 0.05) {
          waste.push({ id: `WST-${String(++wid).padStart(6, '0')}`, date, meal, dishId: d.id, ingredientId: null, kg: round(left), reason: 'overproduction', note: 'Leftover after service (simulated)', source: 'seed' });
        }
        return { dishId: d.id, preparedKg: round(prepared) };
      });
      waste.push({ id: `WST-${String(++wid).padStart(6, '0')}`, date, meal, dishId: null, ingredientId: null, kg: round(actual * 0.022 * Math.exp(0.12 * normal(rng))), reason: 'plate', note: 'Plate waste, all dishes (simulated)', source: 'seed' });
      records.push({
        id: `REC-${String(++rid).padStart(5, '0')}`, date, meal, mainDishId: main, enrolled: cal.enrolled,
        actualCovers: actual, cookedCovers: cooked, shortfallCovers: Math.max(0, actual - cooked), dishes: lines,
      });
    }
    if (rng() < 0.11) {
      const ingr = perishables[Math.floor(rng() * perishables.length)];
      const qty = ingr.unit === 'pcs' ? Math.round(10 + rng() * 40) : round(2 + rng() * 6, 1);
      waste.push({ id: `WST-${String(++wid).padStart(6, '0')}`, date, meal: 'L', dishId: null, ingredientId: ingr.id, kg: qty, reason: 'spoilage', note: `${ingr.name} spoiled in storage (simulated)`, source: 'seed' });
    }
  });

  // ---- Stock on hand at the demo date ----
  const recent = records.filter((r) => r.date >= addDays(DEMO_TODAY, -14));
  const daily = new Map<string, number>();
  for (const r of recent) {
    for (const line of dishesFor(DISHES, r.mainDishId, r.meal)) {
      for (const rc of RECIPES.filter((x) => x.dishId === line.id)) {
        daily.set(rc.ingredientId, (daily.get(rc.ingredientId) ?? 0) + (r.actualCovers * line.takeRate * rc.qtyPerPortion) / 14);
      }
    }
  }
  const lots: StockLot[] = [];
  let lid = 0;
  for (const i of INGREDIENTS) {
    const need = daily.get(i.id) ?? 1;
    const perish = i.shelfLifeDays <= 7;
    let days = perish ? 1.5 + rng() * 1.5 : 6 + rng() * 6;
    if (i.id === 'ING-TOOR') days = 0.8; // scenario: dal running low -> stock-out risk alert
    const total = need * days;
    const ages = perish ? [1, 0] : [12, 3];
    const split = [0.4, 0.6];
    ages.forEach((age, k) => {
      const received = addDays(DEMO_TODAY, -Math.min(age, i.shelfLifeDays - 1));
      const qty = i.unit === 'pcs' ? Math.round(total * split[k]) : round(total * split[k], 1);
      if (qty > 0) lots.push({ id: `LOT-${String(++lid).padStart(5, '0')}`, ingredientId: i.id, qty, receivedDate: received, expiryDate: addDays(received, i.shelfLifeDays), costPerUnit: i.costPerUnit, poId: null });
    });
  }
  // scenario: an over-sized paneer delivery that expires tomorrow -> expiry-risk alert
  lots.push({ id: `LOT-${String(++lid).padStart(5, '0')}`, ingredientId: 'ING-PANEER', qty: 90, receivedDate: '2026-12-18', expiryDate: '2026-12-21', costPerUnit: 360, poId: 'PO-0001' });

  const pos: PurchaseOrder[] = [
    { id: 'PO-0001', supplierId: 'SUP-DAIRY', status: 'received', createdDate: '2026-12-16', expectedDate: '2026-12-18', lines: [{ ingredientId: 'ING-PANEER', qty: 90, unitCost: 360 }], createdBy: 'manager', approvedBy: 'manager', note: 'Simulated history' },
    { id: 'PO-0002', supplierId: 'SUP-VEG', status: 'sent', createdDate: '2026-12-19', expectedDate: '2026-12-21', lines: [{ ingredientId: 'ING-ONION', qty: 100, unitCost: 35 }, { ingredientId: 'ING-POTATO', qty: 100, unitCost: 25 }], createdBy: 'storekeeper', approvedBy: 'manager', note: 'Simulated history' },
  ];

  return {
    version: 1,
    meta: {
      simulated: true, seed, generatedAt: new Date().toISOString(), today: DEMO_TODAY,
      description: 'SIMULATED dataset for a fictional 1,200-diner campus mess. Generated by src/data/generate.ts with a fixed seed. Not real data.',
    },
    settings: {
      siteName: 'Demo Campus Mess (simulated)', enrolled,
      cu: 60, co: 35, reviewPeriodDays: 7, horizonDays: 14, trainingWindowDays: 84, spikeThresholdPct: 15, wasteAnomalyMultiplier: 2,
    },
    suppliers: SUPPLIERS, ingredients: INGREDIENTS, dishes: DISHES, recipes: RECIPES, menu: MENU,
    calendar, records, waste, lots, movements: [], pos, plans: [], acks: [],
    audit: [{ id: 'AUD-000001', ts: new Date().toISOString(), role: 'system', action: 'seed', entity: 'store', summary: `Simulated dataset generated (seed ${seed})` }],
  };
}
