// SmartStock AI REST API (Stage 6 §A6). Every write is validated (Zod), permission-checked (simulated
// role from the X-Role header) and written to the append-only audit log.
import express, { type NextFunction, type Request, type Response } from 'express';
import type { z } from 'zod';
import type { Meal, PoStatus, Role, StockLot, StoreData } from '../shared/types.ts';
import { MEAL_NAMES, MEALS, ROLES, WASTE_REASONS } from '../shared/types.ts';
import * as S from '../shared/schemas.ts';
import { can, PERMISSIONS, ROLE_LABELS, type Permission } from '../shared/permissions.ts';
import { addDays, dateRange } from '../shared/dates.ts';
import { parseCsv, toCsv } from '../shared/csv.ts';
import { JsonFileStore, nextId } from './store.ts';
import { describeModel, forecastRange } from '../engine/forecast.ts';
import { planDay } from '../engine/production.ts';
import { projectExpiry, stockStatus } from '../engine/reorder.ts';
import { computeAlerts } from '../engine/alerts.ts';
import { dailySeries, kpis, periodBefore, wasteByDish, wasteByWeekdayMeal } from '../engine/kpi.ts';
import { computeInsights, INSIGHTS_PROVIDER } from '../engine/insights.ts';
import { classifyWasteNote } from '../engine/classify.ts';
import { dishesFor } from '../engine/menu.ts';

export class HttpError extends Error {
  constructor(public status: number, message: string, public issues?: { path: string; message: string }[]) { super(message); }
}

const BASE_ADAPTERS = { store: 'JSON file (local)', insights: INSIGHTS_PROVIDER, classifier: 'keyword rules (offline)' };

function parse<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const r = schema.safeParse(body);
  if (!r.success) {
    throw new HttpError(400, 'Validation failed', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

function roleOf(req: Request): Role {
  const r = req.header('x-role') as Role | undefined;
  if (!r || !ROLES.includes(r)) throw new HttpError(401, 'Missing or unknown X-Role header (simulated role)');
  return r;
}

function need(req: Request, p: Permission): Role {
  const role = roleOf(req);
  if (!can(role, p)) throw new HttpError(403, `The ${ROLE_LABELS[role]} role cannot do this (${p}).`);
  return role;
}

const q = (req: Request, k: string) => (typeof req.query[k] === 'string' ? (req.query[k] as string) : undefined);

function sendCsv(res: Response, name: string, rows: Record<string, unknown>[], cols?: string[]) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="smartstock_${name}_SIMULATED.csv"`);
  res.send('\uFEFF' + toCsv(rows, cols));
}

export function createApp(store: JsonFileStore, opts: { csp?: boolean; storeLabel?: string } = {}) {
  const ADAPTERS = { ...BASE_ADAPTERS, store: opts.storeLabel ?? BASE_ADAPTERS.store };
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (opts.csp) {
      res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    }
    next();
  });
  app.use('/api', express.json({ limit: '3mb' }));

  const D = () => store.data;
  const ctx = () => store.context();
  const today = () => D().meta.today;
  const exists = (list: { id: string }[], id: string | null | undefined, label: string) => {
    if (id && !list.some((x) => x.id === id)) throw new HttpError(400, `Unknown ${label}: ${id}`);
  };

  // ---------- meta ----------
  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });
  app.get('/api/meta', (_req, res) => {
    const d = D();
    res.json({
      today: d.meta.today, simulated: d.meta.simulated, description: d.meta.description, seed: d.meta.seed,
      site: d.settings.siteName, enrolled: d.settings.enrolled, roles: ROLES, roleLabels: ROLE_LABELS, permissions: PERMISSIONS, adapters: ADAPTERS,
      lastRecordDate: ctx().lastRecordDate,
      lookups: {
        dishes: d.dishes.map((x) => ({ id: x.id, name: x.name, meals: x.meals, role: x.role, portionG: x.portionG, takeRate: x.takeRate })),
        ingredients: d.ingredients.map((x) => ({ id: x.id, name: x.name, unit: x.unit, costPerUnit: x.costPerUnit, shelfLifeDays: x.shelfLifeDays, supplierId: x.supplierId, packSize: x.packSize })),
        suppliers: d.suppliers.map((x) => ({ id: x.id, name: x.name, cutoffTime: x.cutoffTime })),
      },
    });
  });

  // ---------- dashboard ----------
  app.get('/api/dashboard', (req, res) => {
    const c = ctx();
    const days = Math.min(365, Math.max(7, Number(q(req, 'days') ?? 28) || 28));
    const to = c.lastRecordDate ?? addDays(c.today, -1);
    const from = addDays(to, -(days - 1));
    const prev = periodBefore(from, to);
    const ho = c.holdout();
    const series = dailySeries(c, addDays(to, -27), to).map((x) => ({ date: x.date, actual: x.covers, forecast: null as number | null, p10: null as number | null, p90: null as number | null }));
    const byDate = new Map<string, { p50: number; p10: number; p90: number }>();
    for (const f of c.forecast.filter((x) => x.date < addDays(c.today, 14))) {
      const v = byDate.get(f.date) ?? { p50: 0, p10: 0, p90: 0 };
      v.p50 += f.p50; v.p10 += f.p10; v.p90 += f.p90; byDate.set(f.date, v);
    }
    for (const [date, v] of byDate) series.push({ date, actual: null as unknown as number, forecast: v.p50, p10: v.p10, p90: v.p90 });
    const alerts = computeAlerts(c);
    res.json({
      today: c.today, from, to, days, kpis: kpis(c, from, to), prev: kpis(c, prev.from, prev.to),
      accuracy: ho ? { model: ho.model, naive: ho.naive, from: ho.from, to: ho.to } : null,
      series, alerts: alerts.filter((a) => !a.acknowledged).slice(0, 5), alertCount: alerts.filter((a) => !a.acknowledged).length,
      insights: computeInsights(c).slice(0, 3), adapters: ADAPTERS,
    });
  });

  // ---------- forecast ----------
  app.get('/api/forecast', (req, res) => {
    const c = ctx();
    const days = Math.min(28, Math.max(1, Number(q(req, 'days') ?? D().settings.horizonDays) || 14));
    let points = c.forecast.filter((f) => f.date < addDays(c.today, days));
    if (points.length < days * 3) {
      // Horizon beyond the cached range: compute it on demand with the same fitted models.
      points = forecastRange({ records: c.s.records, calendar: c.s.calendar, menu: c.s.menu, defaultEnrolled: c.s.settings.enrolled, origin: c.today, days, windowDays: c.s.settings.trainingWindowDays, models: c.models });
    }
    const ho = c.holdout();
    const recent = c.s.records.filter((r) => r.date >= addDays(c.today, -28)).map((r) => ({ date: r.date, meal: r.meal, actual: r.actualCovers }));
    res.json({
      today: c.today, days, points, recent,
      holdout: ho, models: Object.fromEntries(MEALS.map((m) => [m, describeModel(c.models[m])])),
    });
  });

  // ---------- production plan ----------
  app.get('/api/plan', (req, res) => {
    const c = ctx();
    const date = q(req, 'date') ?? addDays(c.today, 1);
    parse(S.isoDate, date);
    if (date < c.today || date > addDays(c.today, 27)) throw new HttpError(400, 'Plans are available from today up to 27 days ahead.');
    const cu = q(req, 'cu') !== undefined ? parse(S.settingsSchema.shape.cu, q(req, 'cu')) : undefined;
    const co = q(req, 'co') !== undefined ? parse(S.settingsSchema.shape.co, q(req, 'co')) : undefined;
    res.json({ date, cu: cu ?? D().settings.cu, co: co ?? D().settings.co, meals: planDay(c, date, cu, co) });
  });

  app.post('/api/plan/approve', (req, res) => {
    const role = need(req, 'plan:approve');
    const body = parse(S.planApproveSchema, req.body);
    const c = ctx();
    if (body.date < c.today) throw new HttpError(400, 'Cannot approve a plan for a past date.');
    const plan = planDay(c, body.date).find((p) => p.meal === body.meal)!;
    for (const o of body.overrides) if (!plan.dishes.some((d) => d.dishId === o.dishId)) throw new HttpError(400, `Dish ${o.dishId} is not on this meal's menu.`);
    const dishes = plan.dishes.map((d) => ({ dishId: d.dishId, kg: body.overrides.find((o) => o.dishId === d.dishId)?.kg ?? d.plannedKg }));
    const saved = store.mutate(role, 'approve', 'plan', `Plan ${body.date} ${MEAL_NAMES[body.meal]}: ${plan.plannedCovers} covers, ${body.overrides.length} override(s)`, (d) => {
      d.plans = d.plans.filter((p) => !(p.date === body.date && p.meal === body.meal));
      const p = { id: nextId('PLN', d.plans), date: body.date, meal: body.meal as Meal, plannedCovers: plan.plannedCovers, approvedBy: role, approvedAt: new Date().toISOString(), dishes, overrides: body.overrides };
      d.plans.push(p);
      return p;
    });
    res.json(saved);
  });

  // ---------- master data (generic CRUD) ----------
  const checkRefs = (entity: S.EntityName, v: Record<string, unknown>, d: StoreData) => {
    if (entity === 'ingredients') exists(d.suppliers, v.supplierId as string, 'supplier');
    if (entity === 'recipes') { exists(d.dishes, v.dishId as string, 'dish'); exists(d.ingredients, v.ingredientId as string, 'ingredient'); }
    if (entity === 'menu') {
      exists(d.dishes, v.mainDishId as string, 'dish');
      const dish = d.dishes.find((x) => x.id === v.mainDishId)!;
      if (dish.role !== 'main' || !dish.meals.includes(v.meal as Meal)) throw new HttpError(400, `${dish.name} is not a main dish for ${MEAL_NAMES[v.meal as Meal]}.`);
    }
  };
  const usedBy = (entity: S.EntityName, id: string, d: StoreData): string | null => {
    if (entity === 'suppliers' && d.ingredients.some((i) => i.supplierId === id)) return 'ingredients use this supplier';
    if (entity === 'ingredients' && d.recipes.some((r) => r.ingredientId === id)) return 'recipes use this ingredient';
    if (entity === 'ingredients' && d.lots.some((l) => l.ingredientId === id && l.qty > 0)) return 'stock lots exist for this ingredient';
    if (entity === 'dishes' && d.menu.some((m) => m.mainDishId === id)) return 'the weekly menu uses this dish';
    if (entity === 'dishes' && d.records.some((r) => r.dishes.some((x) => x.dishId === id))) return 'daily records reference this dish';
    return null;
  };
  const prefix: Record<S.EntityName, string> = { suppliers: 'SUP', ingredients: 'ING', dishes: 'DSH', recipes: 'RCP', menu: 'MENU', calendar: 'CAL' };
  const entityOf = (req: Request): S.EntityName => {
    const e = req.params.entity as S.EntityName;
    if (!(e in S.ENTITY_SCHEMAS)) throw new HttpError(404, `Unknown dataset: ${e}`);
    return e;
  };

  app.get('/api/master/:entity', (req, res) => {
    const e = entityOf(req);
    let rows = D()[e] as { id: string }[];
    if (e === 'calendar') {
      const from = q(req, 'from') ?? addDays(today(), -30);
      const to = q(req, 'to') ?? addDays(today(), 60);
      rows = D().calendar.filter((c) => c.date >= from && c.date <= to);
    }
    res.json(rows);
  });

  app.post('/api/master/:entity', (req, res) => {
    const e = entityOf(req);
    const role = need(req, `${e}:write` as Permission);
    const v = parse(S.ENTITY_SCHEMAS[e] as z.ZodType, req.body) as Record<string, unknown>;
    const d = D();
    checkRefs(e, v, d);
    const list = d[e] as unknown as { id: string }[];
    if (e === 'calendar' && d.calendar.some((c) => c.date === v.date)) throw new HttpError(409, `A calendar entry for ${v.date} already exists; edit it instead.`);
    if (e === 'menu' && d.menu.some((m) => m.weekday === v.weekday && m.meal === v.meal)) throw new HttpError(409, 'That weekday and meal already has a menu slot; edit it instead.');
    const id = e === 'calendar' ? `CAL-${v.date}` : nextId(prefix[e], list);
    const row = { ...v, id };
    store.mutate(role, 'create', e, `Created ${id}${v.name ? ` (${v.name})` : ''}`, (dd) => { (dd[e] as unknown as object[]).push(row); });
    res.status(201).json(row);
  });

  app.put('/api/master/:entity/:id', (req, res) => {
    const e = entityOf(req);
    const role = need(req, `${e}:write` as Permission);
    const v = parse(S.ENTITY_SCHEMAS[e] as z.ZodType, req.body) as Record<string, unknown>;
    const d = D();
    const list = d[e] as unknown as { id: string }[];
    const idx = list.findIndex((x) => x.id === req.params.id);
    if (idx < 0) throw new HttpError(404, `Not found: ${req.params.id}`);
    checkRefs(e, v, d);
    if (e === 'calendar' && v.date !== (list[idx] as unknown as { date: string }).date) throw new HttpError(400, 'The date of a calendar entry cannot be changed; delete and re-create it.');
    const row = { ...list[idx], ...v, id: req.params.id };
    store.mutate(role, 'update', e, `Updated ${req.params.id}`, (dd) => { (dd[e] as unknown as object[])[idx] = row; });
    res.json(row);
  });

  app.delete('/api/master/:entity/:id', (req, res) => {
    const e = entityOf(req);
    const role = need(req, `${e}:write` as Permission);
    const list = D()[e] as unknown as { id: string }[];
    if (!list.some((x) => x.id === req.params.id)) throw new HttpError(404, `Not found: ${req.params.id}`);
    const why = usedBy(e, String(req.params.id), D());
    if (why) throw new HttpError(409, `Cannot delete ${req.params.id}: ${why}.`);
    store.mutate(role, 'delete', e, `Deleted ${req.params.id}`, (dd) => {
      (dd as unknown as Record<string, unknown>)[e] = list.filter((x) => x.id !== req.params.id);
      if (e === 'dishes') dd.recipes = dd.recipes.filter((r) => r.dishId !== req.params.id);
    });
    res.status(204).end();
  });

  // ---------- daily meal records ----------
  app.get('/api/records', (req, res) => {
    const from = q(req, 'from') ?? addDays(today(), -14);
    const to = q(req, 'to') ?? today();
    res.json(D().records.filter((r) => r.date >= from && r.date <= to).sort((a, b) => (b.date + b.meal).localeCompare(a.date + a.meal)));
  });

  app.post('/api/records', (req, res) => {
    const role = need(req, 'records:write');
    const v = parse(S.recordSchema, req.body);
    const d = D();
    if (v.date > today()) throw new HttpError(400, 'Records cannot be entered for future dates.');
    exists(d.dishes, v.mainDishId, 'dish');
    for (const x of v.dishes) exists(d.dishes, x.dishId, 'dish');
    const cal = d.calendar.find((c) => c.date === v.date);
    const enrolled = cal?.enrolled ?? d.settings.enrolled;
    if (v.actualCovers > enrolled) throw new HttpError(400, `Actual covers (${v.actualCovers}) exceed enrolled diners (${enrolled}).`);
    const plan = d.plans.find((p) => p.date === v.date && p.meal === v.meal);
    let cooked = plan?.plannedCovers;
    if (cooked === undefined) {
      const perCover = v.dishes.reduce((a, x) => { const dish = d.dishes.find((y) => y.id === x.dishId)!; return a + (dish.takeRate * dish.portionG) / 1000; }, 0);
      const prepared = v.dishes.reduce((a, x) => a + x.preparedKg, 0);
      cooked = perCover > 0 ? Math.round(prepared / perCover) : v.actualCovers;
    }
    const existing = d.records.find((r) => r.date === v.date && r.meal === v.meal);
    const rec = { id: existing?.id ?? nextId('REC', d.records, 5), date: v.date, meal: v.meal as Meal, mainDishId: v.mainDishId, enrolled, actualCovers: v.actualCovers, cookedCovers: cooked, shortfallCovers: v.shortfallCovers, dishes: v.dishes };
    store.mutate(role, existing ? 'update' : 'create', 'record', `${existing ? 'Updated' : 'Recorded'} ${v.date} ${MEAL_NAMES[v.meal]}: ${v.actualCovers} covers`, (dd) => {
      dd.records = dd.records.filter((r) => r.id !== rec.id);
      dd.records.push(rec);
      dd.records.sort((a, b) => (a.date + MEALS.indexOf(a.meal)).localeCompare(b.date + MEALS.indexOf(b.meal)));
    });
    res.status(existing ? 200 : 201).json(rec);
  });

  // ---------- waste ----------
  app.get('/api/waste', (req, res) => {
    const c = ctx();
    const to = q(req, 'to') ?? c.today;
    const from = q(req, 'from') ?? addDays(to, -27);
    const entries = D().waste.filter((w) => w.date >= from && w.date <= to).sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    const yFrom = addDays(c.lastRecordDate ?? to, -364);
    const year = kpis(c, yFrom, c.lastRecordDate ?? to);
    res.json({
      from, to, entries: entries.slice(0, 300), totalEntries: entries.length,
      kpis: kpis(c, from, to), byDish: wasteByDish(c, from, to), byWeekdayMeal: wasteByWeekdayMeal(c, from, to),
      series: dailySeries(c, from, to < (c.lastRecordDate ?? to) ? to : (c.lastRecordDate ?? to)),
      annual: { from: yFrom, to: c.lastRecordDate, overproductionRs: year.wasteRs.overproduction, plateRs: year.wasteRs.plate, spoilageRs: year.wasteRs.spoilage, totalRs: year.totalWasteRs, overproductionKg: year.wasteKg.overproduction },
      reasons: WASTE_REASONS,
    });
  });

  app.post('/api/waste/classify', (req, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 200) : '';
    res.json(classifyWasteNote(note));
  });

  app.post('/api/waste', (req, res) => {
    const role = need(req, 'waste:write');
    const v = parse(S.wasteSchema, req.body);
    const d = D();
    if (v.date > today()) throw new HttpError(400, 'Waste cannot be logged for a future date.');
    if (v.date < addDays(today(), -60)) throw new HttpError(400, 'Entries older than 60 days must be imported, not typed in.');
    exists(d.dishes, v.dishId, 'dish');
    exists(d.ingredients, v.ingredientId, 'ingredient');
    if (v.dishId && !d.dishes.find((x) => x.id === v.dishId)!.meals.includes(v.meal as Meal)) throw new HttpError(400, 'That dish is not served at this meal.');
    const entry = { id: nextId('WST', d.waste, 6), ...v, meal: v.meal as Meal, source: 'user' as const };
    store.mutate(role, 'create', 'waste', `Logged ${v.kg} kg ${v.reason} (${v.date} ${MEAL_NAMES[v.meal]})`, (dd) => { dd.waste.push(entry); });
    res.status(201).json(entry);
  });

  app.delete('/api/waste/:id', (req, res) => {
    const role = need(req, 'waste:write');
    const w = D().waste.find((x) => x.id === req.params.id);
    if (!w) throw new HttpError(404, 'Waste entry not found');
    if (w.source === 'seed') throw new HttpError(409, 'Seeded history entries cannot be deleted; only entries made in the app can be.');
    store.mutate(role, 'delete', 'waste', `Deleted ${w.id} (${w.kg} kg ${w.reason})`, (dd) => { dd.waste = dd.waste.filter((x) => x.id !== w.id); });
    res.status(204).end();
  });

  // ---------- inventory ----------
  app.get('/api/inventory', (_req, res) => {
    const c = ctx();
    const rows = stockStatus(c);
    res.json({
      today: c.today, rows, lots: D().lots.filter((l) => l.qty > 0).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate)),
      projections: projectExpiry(c), pos: [...D().pos].sort((a, b) => b.id.localeCompare(a.id)), suppliers: D().suppliers,
      movements: D().movements.slice(-50).reverse(),
    });
  });

  app.post('/api/inventory/receive', (req, res) => {
    const role = need(req, 'inventory:write');
    const v = parse(S.receiveSchema, req.body);
    exists(D().ingredients, v.ingredientId, 'ingredient');
    if (v.expiryDate < today()) throw new HttpError(400, 'Expiry date is in the past: do not receive expired stock.');
    const ing = D().ingredients.find((i) => i.id === v.ingredientId)!;
    const lot = store.mutate(role, 'receive', 'stock', `Received ${v.qty} ${ing.unit} ${ing.name}, expiry ${v.expiryDate}`, (d) => {
      const l: StockLot = { id: nextId('LOT', d.lots, 5), ingredientId: v.ingredientId, qty: v.qty, receivedDate: d.meta.today, expiryDate: v.expiryDate, costPerUnit: v.costPerUnit, poId: v.poId };
      d.lots.push(l);
      d.movements.push({ id: nextId('MOV', d.movements, 6), date: d.meta.today, lotId: l.id, ingredientId: l.ingredientId, type: 'receive', qty: v.qty, reason: 'Goods received', role });
      return l;
    });
    res.status(201).json(lot);
  });

  app.post('/api/inventory/adjust', (req, res) => {
    const role = need(req, 'inventory:write');
    const v = parse(S.adjustSchema, req.body);
    const lot = D().lots.find((l) => l.id === v.lotId);
    if (!lot) throw new HttpError(404, 'Lot not found');
    if (lot.qty + v.qtyDelta < 0) throw new HttpError(400, `Adjustment would make the lot negative (on hand ${lot.qty}).`);
    const updated = store.mutate(role, 'adjust', 'stock', `Adjusted ${lot.id} by ${v.qtyDelta}: ${v.reason}`, (d) => {
      const l = d.lots.find((x) => x.id === v.lotId)!;
      l.qty = Math.round((l.qty + v.qtyDelta) * 1000) / 1000;
      d.movements.push({ id: nextId('MOV', d.movements, 6), date: d.meta.today, lotId: l.id, ingredientId: l.ingredientId, type: v.qtyDelta < 0 ? 'issue' : 'adjust', qty: v.qtyDelta, reason: v.reason, role });
      return l;
    });
    res.json(updated);
  });

  // ---------- purchase orders ----------
  app.post('/api/po', (req, res) => {
    const role = need(req, 'po:create');
    const v = parse(S.poCreateSchema, req.body);
    const d = D();
    exists(d.suppliers, v.supplierId, 'supplier');
    for (const l of v.lines) {
      exists(d.ingredients, l.ingredientId, 'ingredient');
      if (d.ingredients.find((i) => i.id === l.ingredientId)!.supplierId !== v.supplierId) throw new HttpError(400, `${l.ingredientId} is not supplied by ${v.supplierId}.`);
    }
    const lead = Math.max(...v.lines.map((l) => d.ingredients.find((i) => i.id === l.ingredientId)!.leadTimeDays));
    const po = store.mutate(role, 'create', 'po', `Draft PO for ${v.supplierId} (${v.lines.length} lines)`, (dd) => {
      const p = { id: nextId('PO', dd.pos), supplierId: v.supplierId, status: 'draft' as PoStatus, createdDate: dd.meta.today, expectedDate: addDays(dd.meta.today, lead), lines: v.lines, createdBy: role, approvedBy: null, note: v.note };
      dd.pos.push(p);
      return p;
    });
    res.status(201).json(po);
  });

  const TRANSITIONS: Record<string, { from: PoStatus[]; to: PoStatus; perm: Permission }> = {
    approve: { from: ['draft'], to: 'approved', perm: 'po:approve' },
    send: { from: ['approved'], to: 'sent', perm: 'po:send' },
    receive: { from: ['approved', 'sent'], to: 'received', perm: 'po:receive' },
    cancel: { from: ['draft', 'approved', 'sent'], to: 'cancelled', perm: 'po:cancel' },
  };
  app.post('/api/po/:id/:action', (req, res) => {
    const t = TRANSITIONS[String(req.params.action)];
    if (!t) throw new HttpError(404, 'Unknown action');
    const role = need(req, t.perm);
    const po = D().pos.find((p) => p.id === req.params.id);
    if (!po) throw new HttpError(404, 'PO not found');
    if (!t.from.includes(po.status)) throw new HttpError(409, `Cannot ${req.params.action} a PO that is ${po.status}.`);
    const updated = store.mutate(role, String(req.params.action), 'po', `${po.id}: ${po.status} → ${t.to}`, (d) => {
      const p = d.pos.find((x) => x.id === po.id)!;
      p.status = t.to;
      if (t.to === 'approved') p.approvedBy = role;
      if (t.to === 'received') {
        for (const line of p.lines) {
          const ing = d.ingredients.find((i) => i.id === line.ingredientId)!;
          const lot: StockLot = { id: nextId('LOT', d.lots, 5), ingredientId: line.ingredientId, qty: line.qty, receivedDate: d.meta.today, expiryDate: addDays(d.meta.today, ing.shelfLifeDays), costPerUnit: line.unitCost, poId: p.id };
          d.lots.push(lot);
          d.movements.push({ id: nextId('MOV', d.movements, 6), date: d.meta.today, lotId: lot.id, ingredientId: lot.ingredientId, type: 'receive', qty: line.qty, reason: `Received against ${p.id}`, role });
        }
      }
      return p;
    });
    res.json(updated);
  });

  app.get('/api/po/:id/export.csv', (req, res) => {
    const po = D().pos.find((p) => p.id === req.params.id);
    if (!po) throw new HttpError(404, 'PO not found');
    const sup = D().suppliers.find((s) => s.id === po.supplierId);
    sendCsv(res, po.id, po.lines.map((l) => {
      const ing = D().ingredients.find((i) => i.id === l.ingredientId);
      return { po: po.id, status: po.status, supplier: sup?.name, expected_date: po.expectedDate, item: ing?.name, unit: ing?.unit, qty: l.qty, unit_cost_inr: l.unitCost, line_total_inr: Math.round(l.qty * l.unitCost) };
    }));
  });

  // ---------- alerts & insights ----------
  app.get('/api/alerts', (_req, res) => { res.json(computeAlerts(ctx())); });
  app.post('/api/alerts/ack', (req, res) => {
    const role = need(req, 'alerts:ack');
    const id = typeof req.body?.id === 'string' ? req.body.id : '';
    if (!computeAlerts(ctx()).some((a) => a.id === id)) throw new HttpError(404, 'Alert not found (it may have cleared).');
    store.mutate(role, 'acknowledge', 'alert', `Acknowledged ${id}`, (d) => { if (!d.acks.includes(id)) d.acks.push(id); });
    res.json({ ok: true });
  });
  app.get('/api/insights', (_req, res) => { res.json({ provider: INSIGHTS_PROVIDER, insights: computeInsights(ctx()) }); });

  // ---------- settings & audit ----------
  app.get('/api/settings', (_req, res) => { res.json(D().settings); });
  app.put('/api/settings', (req, res) => {
    const role = need(req, 'settings:write');
    const v = parse(S.settingsSchema, req.body);
    const changed = Object.entries(v).filter(([k, x]) => x !== undefined && (D().settings as unknown as Record<string, unknown>)[k] !== x);
    store.mutate(role, 'update', 'settings', changed.length ? changed.map(([k, x]) => `${k}=${x}`).join(', ') : 'No change', (d) => { Object.assign(d.settings, Object.fromEntries(changed)); });
    res.json(D().settings);
  });
  app.get('/api/audit', (req, res) => {
    const limit = Math.min(1000, Number(q(req, 'limit') ?? 200) || 200);
    res.json(D().audit.slice(-limit).reverse());
  });
  app.post('/api/admin/reset-demo', (req, res) => {
    const role = need(req, 'demo:reset');
    store.reset(role);
    res.json({ ok: true });
  });

  // ---------- CSV export / import ----------
  app.get('/api/export/:dataset', (req, res) => {
    const d = D();
    const c = ctx();
    const name = String(req.params.dataset).replace(/\.csv$/, '');
    const dish = (id: string | null) => (id ? d.dishes.find((x) => x.id === id)?.name ?? id : '');
    const ingName = (id: string | null) => (id ? d.ingredients.find((x) => x.id === id)?.name ?? id : '');
    switch (name) {
      case 'records': return sendCsv(res, name, d.records.map((r) => ({ id: r.id, date: r.date, meal: r.meal, main_dish: dish(r.mainDishId), enrolled: r.enrolled, actual_covers: r.actualCovers, cooked_covers: r.cookedCovers, shortfall_covers: r.shortfallCovers, prepared_kg: Math.round(r.dishes.reduce((a, x) => a + x.preparedKg, 0) * 10) / 10 })));
      case 'waste': return sendCsv(res, name, d.waste.map((w) => ({ id: w.id, date: w.date, meal: w.meal, dish: dish(w.dishId), ingredient: ingName(w.ingredientId), kg: w.kg, reason: w.reason, note: w.note, source: w.source })));
      case 'calendar': return sendCsv(res, name, d.calendar.map(({ date, dayType, enrolled, note }) => ({ date, dayType, enrolled, note })), ['date', 'dayType', 'enrolled', 'note']);
      case 'ingredients': return sendCsv(res, name, d.ingredients as unknown as Record<string, unknown>[]);
      case 'suppliers': return sendCsv(res, name, d.suppliers as unknown as Record<string, unknown>[]);
      case 'dishes': return sendCsv(res, name, d.dishes.map((x) => ({ ...x, meals: x.meals.join('|') })));
      case 'recipes': return sendCsv(res, name, d.recipes.map((r) => ({ ...r, dish: dish(r.dishId), ingredient: ingName(r.ingredientId) })));
      case 'stock': return sendCsv(res, name, stockStatus(c).map((r) => ({ ingredient: r.ingredient.name, unit: r.ingredient.unit, on_hand: r.onHand, on_order: r.onOrder, avg_daily_need: r.avgDaily, days_of_cover: r.daysOfCover, nearest_expiry: r.nearestExpiry, suggested_order: r.suggestedQty, status: r.status })));
      case 'forecast': return sendCsv(res, name, c.forecast.map((f) => ({ date: f.date, meal: f.meal, day_type: f.dayType, main_dish: dish(f.mainDishId), p10: f.p10, p50: f.p50, p90: f.p90, naive_same_day_last_week: f.naive })));
      case 'plan': {
        const date = q(req, 'date') ?? addDays(c.today, 1);
        parse(S.isoDate, date);
        return sendCsv(res, `${name}_${date}`, planDay(c, date).flatMap((p) => p.dishes.map((x) => ({ date, meal: MEAL_NAMES[p.meal], planned_covers: p.plannedCovers, dish: x.name, planned_kg: d.plans.find((a) => a.date === date && a.meal === p.meal)?.dishes.find((y) => y.dishId === x.dishId)?.kg ?? x.plannedKg, habit_kg: x.habitKg, approved: p.approved ? 'yes' : 'no' }))));
      }
      case 'audit': return sendCsv(res, name, d.audit as unknown as Record<string, unknown>[]);
      default: throw new HttpError(404, `Unknown export: ${name}`);
    }
  });

  const IMPORTERS = {
    calendar: { perm: 'calendar:write' as Permission, schema: S.calendarSchema, key: (v: Record<string, unknown>) => `CAL-${v.date}`, list: 'calendar' as const },
    ingredients: { perm: 'ingredients:write' as Permission, schema: S.ingredientSchema, key: (v: Record<string, unknown>) => v.id as string, list: 'ingredients' as const },
    waste: { perm: 'waste:write' as Permission, schema: S.wasteSchema, key: () => '', list: 'waste' as const },
  };
  app.post('/api/import/:dataset', (req, res) => {
    const imp = IMPORTERS[String(req.params.dataset) as keyof typeof IMPORTERS];
    if (!imp) throw new HttpError(404, 'Import supports: calendar, ingredients, waste');
    const role = need(req, imp.perm);
    if (!can(role, 'import:write') && imp.list !== 'waste') throw new HttpError(403, 'Your role cannot import this dataset.');
    const body = parse(S.importSchema, req.body);
    const { header, rows } = parseCsv(body.csv);
    if (rows.length > 5000) throw new HttpError(400, 'At most 5,000 rows per import.');
    const errors: { row: number; messages: string[] }[] = [];
    const valid: Record<string, unknown>[] = [];
    rows.forEach((raw, i) => {
      const obj: Record<string, unknown> = Object.fromEntries(Object.entries(raw).filter(([, x]) => x !== ''));
      if (imp.list === 'waste') { obj.dishId = obj.dishId ?? null; obj.ingredientId = obj.ingredientId ?? null; }
      const r = imp.schema.safeParse(obj);
      const msgs: string[] = r.success ? [] : r.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`);
      if (r.success) {
        const v = r.data as Record<string, unknown>;
        try {
          if (imp.list === 'ingredients') exists(D().suppliers, v.supplierId as string, 'supplier');
          if (imp.list === 'waste') {
            exists(D().dishes, v.dishId as string, 'dish'); exists(D().ingredients, v.ingredientId as string, 'ingredient');
            if ((v.date as string) > today()) msgs.push('date: cannot be in the future');
          }
          if (imp.list === 'ingredients' && !v.id) msgs.push('id: required for ingredient import (ING-…)');
        } catch (e) { msgs.push((e as Error).message); }
        if (!msgs.length) valid.push(v);
      }
      if (msgs.length) errors.push({ row: i + 2, messages: msgs });
    });
    let applied = 0;
    if (body.commit && valid.length) {
      store.mutate(role, 'import', imp.list, `Imported ${valid.length} ${imp.list} row(s) from CSV`, (d) => {
        for (const v of valid) {
          if (imp.list === 'waste') d.waste.push({ id: nextId('WST', d.waste, 6), ...(v as object), source: 'user' } as StoreData['waste'][number]);
          else {
            const list = d[imp.list] as unknown as { id: string }[];
            const id = imp.key(v);
            const idx = list.findIndex((x) => x.id === id);
            const row = { ...(idx >= 0 ? list[idx] : {}), ...v, id };
            if (idx >= 0) list[idx] = row; else list.push(row);
          }
          applied++;
        }
        if (imp.list === 'calendar') d.calendar.sort((a, b) => a.date.localeCompare(b.date));
      });
    }
    res.json({ dataset: imp.list, header, total: rows.length, valid: valid.length, errors: errors.slice(0, 200), errorCount: errors.length, committed: body.commit, applied });
  });

  // Calendar helper for the UI: the next N days with day types.
  app.get('/api/calendar/upcoming', (_req, res) => {
    const days = dateRange(today(), addDays(today(), 27));
    res.json(days.map((d) => D().calendar.find((c) => c.date === d) ?? { id: '', date: d, dayType: 'normal', enrolled: D().settings.enrolled, note: '(no entry: treated as normal)' }));
  });

  // Dishes served at a meal on a date (for record entry forms).
  app.get('/api/menu/served', (req, res) => {
    const date = q(req, 'date') ?? today();
    parse(S.isoDate, date);
    const meal = parse(S.meal, q(req, 'meal') ?? 'L');
    const c = ctx();
    const plan = planDay(c, date).find((p) => p.meal === meal);
    const main = plan?.mainDishId ?? null;
    res.json({ date, meal, mainDishId: main, dishes: dishesFor(D().dishes, main, meal).map((x) => ({ id: x.id, name: x.name, plannedKg: plan?.dishes.find((y) => y.dishId === x.id)?.plannedKg ?? null })), existing: D().records.find((r) => r.date === date && r.meal === meal) ?? null });
  });

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Unknown API route')));

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message, issues: err.issues }); return; }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.parse.failed') { res.status(400).json({ error: 'Malformed JSON body' }); return; }
    if (err && typeof err === 'object' && 'type' in err && (err as { type: string }).type === 'entity.too.large') { res.status(413).json({ error: 'Request body too large' }); return; }
    console.error(err);
    res.status(500).json({ error: 'Unexpected server error' });
  });

  return app;
}
