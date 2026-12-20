// Writes the simulated seed dataset to DTET_Project/data/*.csv (npm run seed).
// Deterministic: the same seed always produces the same files.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateStore } from './generate.ts';
import { toCsv } from '../shared/csv.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../data');
fs.mkdirSync(out, { recursive: true });

const s = generateStore();
const dishName = new Map(s.dishes.map((d) => [d.id, d.name]));
const ingName = new Map(s.ingredients.map((i) => [i.id, i.name]));

const files: Record<string, Record<string, unknown>[]> = {
  suppliers: s.suppliers as unknown as Record<string, unknown>[],
  ingredients: s.ingredients as unknown as Record<string, unknown>[],
  dishes: s.dishes.map((d) => ({ ...d, meals: d.meals.join('|') })),
  recipes: s.recipes.map((r) => ({ ...r, dish: dishName.get(r.dishId), ingredient: ingName.get(r.ingredientId) })),
  menu: s.menu as unknown as Record<string, unknown>[],
  calendar: s.calendar as unknown as Record<string, unknown>[],
  meal_records: s.records.map((r) => ({
    id: r.id, date: r.date, meal: r.meal, main_dish_id: r.mainDishId, enrolled: r.enrolled,
    actual_covers: r.actualCovers, cooked_covers: r.cookedCovers, shortfall_covers: r.shortfallCovers,
    prepared_kg_total: Math.round(r.dishes.reduce((a, d) => a + d.preparedKg, 0) * 10) / 10,
  })),
  meal_record_dishes: s.records.flatMap((r) => r.dishes.map((d) => ({ record_id: r.id, date: r.date, meal: r.meal, dish_id: d.dishId, prepared_kg: d.preparedKg }))),
  waste: s.waste as unknown as Record<string, unknown>[],
  stock_lots: s.lots as unknown as Record<string, unknown>[],
  purchase_orders: s.pos.flatMap((p) => p.lines.map((l) => ({ po_id: p.id, supplier_id: p.supplierId, status: p.status, created: p.createdDate, expected: p.expectedDate, ingredient_id: l.ingredientId, qty: l.qty, unit_cost: l.unitCost }))),
};

for (const [name, rows] of Object.entries(files)) {
  fs.writeFileSync(path.join(out, `${name}.csv`), toCsv(rows));
  console.log(`${name}.csv  ${rows.length} rows`);
}
fs.writeFileSync(path.join(out, 'settings.json'), JSON.stringify({ meta: s.meta, settings: s.settings }, null, 2));
console.log(`Wrote ${Object.keys(files).length} CSV files + settings.json to ${out} (SIMULATED DATA, seed ${s.meta.seed})`);
