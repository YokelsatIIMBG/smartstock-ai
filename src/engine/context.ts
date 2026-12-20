// Engine context: fits the models once per data revision and exposes derived views.
import type { CalendarDay, Meal, MealRecord, StoreData } from '../shared/types.ts';
import { addDays } from '../shared/dates.ts';
import { fitAll, forecastRange, holdout, type ForecastPoint, type HoldoutResult, type MealModel } from './forecast.ts';
import { costMaps } from './menu.ts';

export interface EngineContext {
  s: StoreData;
  today: string;
  cal: Map<string, CalendarDay>;
  recordsByKey: Map<string, MealRecord>;
  lastRecordDate: string | null;
  models: Record<Meal, MealModel>;
  /** Forecast points from today over an internal horizon long enough for reordering. */
  forecast: ForecastPoint[];
  fcByKey: Map<string, ForecastPoint>;
  holdout: () => HoldoutResult | null;
  cost: ReturnType<typeof costMaps>;
}

export function buildContext(s: StoreData): EngineContext {
  const today = s.meta.today;
  const cal = new Map(s.calendar.map((c) => [c.date, c]));
  const models = fitAll(s.records, cal, today, s.settings.trainingWindowDays);
  const maxLead = Math.max(1, ...s.ingredients.map((i) => i.leadTimeDays));
  const days = Math.max(s.settings.horizonDays, maxLead + s.settings.reviewPeriodDays + 1, 14);
  const forecast = forecastRange({
    records: s.records, calendar: s.calendar, menu: s.menu, defaultEnrolled: s.settings.enrolled,
    origin: today, days, windowDays: s.settings.trainingWindowDays, models,
  });
  let ho: HoldoutResult | null | undefined;
  const lastRecordDate = s.records.reduce<string | null>((a, r) => (a === null || r.date > a ? r.date : a), null);
  return {
    s, today, cal,
    recordsByKey: new Map(s.records.map((r) => [`${r.date}|${r.meal}`, r])),
    lastRecordDate,
    models, forecast,
    fcByKey: new Map(forecast.map((f) => [`${f.date}|${f.meal}`, f])),
    holdout: () => (ho === undefined ? (ho = holdout(s.records, s.calendar, s.settings.trainingWindowDays)) : ho),
    cost: costMaps(s),
  };
}

export const yesterday = (ctx: EngineContext) => addDays(ctx.today, -1);
