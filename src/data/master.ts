// SIMULATED master data for a fictional 1,200-diner institutional canteen (campus mess, India).
// Prices, shelf lives, pack sizes, suppliers and recipes are ILLUSTRATIVE assumptions chosen to be
// plausible for an Indian vegetarian-plus-eggs mess menu. They are not sourced market data.
import type { Dish, Ingredient, MenuSlot, RecipeLine, Supplier, Meal } from '../shared/types.ts';

export const SUPPLIERS: Supplier[] = [
  { id: 'SUP-DRY', name: 'Dry Goods Wholesaler (fictional)', phone: '+91-00000-00001', cutoffTime: '17:00', category: 'Grocery & dry goods' },
  { id: 'SUP-VEG', name: 'Vegetable Mandi Supplier (fictional)', phone: '+91-00000-00002', cutoffTime: '18:00', category: 'Vegetables' },
  { id: 'SUP-DAIRY', name: 'Dairy Co-operative Supplier (fictional)', phone: '+91-00000-00003', cutoffTime: '16:00', category: 'Dairy & eggs' },
];

const ing = (id: string, name: string, unit: Ingredient['unit'], costPerUnit: number, shelfLifeDays: number, packSize: number, supplierId: string, leadTimeDays: number, storage: Ingredient['storage']): Ingredient =>
  ({ id, name, unit, costPerUnit, shelfLifeDays, packSize, supplierId, leadTimeDays, storage });

export const INGREDIENTS: Ingredient[] = [
  ing('ING-RICE', 'Rice', 'kg', 45, 365, 25, 'SUP-DRY', 2, 'dry'),
  ing('ING-ATTA', 'Wheat flour (atta)', 'kg', 38, 90, 25, 'SUP-DRY', 2, 'dry'),
  ing('ING-TOOR', 'Toor dal', 'kg', 140, 270, 30, 'SUP-DRY', 2, 'dry'),
  ing('ING-CHANA', 'Chickpeas (chana)', 'kg', 95, 270, 25, 'SUP-DRY', 2, 'dry'),
  ing('ING-POHA', 'Poha (flattened rice)', 'kg', 60, 120, 10, 'SUP-DRY', 2, 'dry'),
  ing('ING-OIL', 'Cooking oil', 'l', 140, 365, 15, 'SUP-DRY', 2, 'dry'),
  ing('ING-SUGAR', 'Sugar', 'kg', 44, 365, 50, 'SUP-DRY', 2, 'dry'),
  ing('ING-SPICE', 'Spice mix', 'kg', 400, 180, 1, 'SUP-DRY', 2, 'dry'),
  ing('ING-POTATO', 'Potato', 'kg', 25, 30, 50, 'SUP-VEG', 1, 'dry'),
  ing('ING-ONION', 'Onion', 'kg', 35, 30, 50, 'SUP-VEG', 1, 'dry'),
  ing('ING-TOMATO', 'Tomato', 'kg', 40, 7, 25, 'SUP-VEG', 1, 'chilled'),
  ing('ING-CAULI', 'Cauliflower', 'kg', 40, 4, 10, 'SUP-VEG', 1, 'chilled'),
  ing('ING-MIXVEG', 'Mixed vegetables', 'kg', 50, 4, 10, 'SUP-VEG', 1, 'chilled'),
  ing('ING-LAUKI', 'Bottle gourd (lauki)', 'kg', 30, 5, 10, 'SUP-VEG', 1, 'chilled'),
  ing('ING-PANEER', 'Paneer', 'kg', 360, 3, 5, 'SUP-DAIRY', 1, 'chilled'),
  ing('ING-MILK', 'Milk', 'l', 56, 2, 10, 'SUP-DAIRY', 1, 'chilled'),
  ing('ING-CURD', 'Curd', 'kg', 70, 3, 5, 'SUP-DAIRY', 1, 'chilled'),
  ing('ING-EGG', 'Eggs', 'pcs', 6, 14, 30, 'SUP-DAIRY', 1, 'chilled'),
];

const dish = (id: string, name: string, meals: Meal[], role: Dish['role'], portionG: number, takeRate: number): Dish =>
  ({ id, name, meals, role, portionG, takeRate });

export const DISHES: Dish[] = [
  dish('DSH-POHA', 'Poha', ['B'], 'main', 200, 0.85),
  dish('DSH-PARATHA', 'Aloo paratha', ['B'], 'main', 180, 0.9),
  dish('DSH-TEA', 'Tea / milk', ['B'], 'fixed', 150, 0.8),
  dish('DSH-EGG', 'Boiled eggs (2)', ['B'], 'fixed', 100, 0.5),
  dish('DSH-RICE', 'Steamed rice', ['L', 'D'], 'fixed', 250, 0.8),
  dish('DSH-ROTI', 'Roti (3)', ['L', 'D'], 'fixed', 120, 0.85),
  dish('DSH-DAL', 'Dal tadka', ['L', 'D'], 'fixed', 180, 0.8),
  dish('DSH-CURD', 'Curd', ['L'], 'fixed', 100, 0.6),
  dish('DSH-KHEER', 'Kheer', ['D'], 'fixed', 120, 0.7),
  dish('DSH-CHOLE', 'Chole', ['L', 'D'], 'main', 180, 0.9),
  dish('DSH-PANEER', 'Paneer butter masala', ['L', 'D'], 'main', 160, 0.92),
  dish('DSH-MIXVEG', 'Mixed veg curry', ['L', 'D'], 'main', 170, 0.8),
  dish('DSH-ALOOGOBI', 'Aloo gobi', ['L', 'D'], 'main', 170, 0.85),
  dish('DSH-LAUKI', 'Lauki chana dal', ['L', 'D'], 'main', 170, 0.75),
];

const R: [string, [string, number][]][] = [
  ['DSH-POHA', [['ING-POHA', 0.06], ['ING-ONION', 0.015], ['ING-POTATO', 0.02], ['ING-OIL', 0.008], ['ING-SPICE', 0.002]]],
  ['DSH-PARATHA', [['ING-ATTA', 0.08], ['ING-POTATO', 0.06], ['ING-OIL', 0.012], ['ING-SPICE', 0.002]]],
  ['DSH-TEA', [['ING-MILK', 0.1], ['ING-SUGAR', 0.012]]],
  ['DSH-EGG', [['ING-EGG', 2]]],
  ['DSH-RICE', [['ING-RICE', 0.09]]],
  ['DSH-ROTI', [['ING-ATTA', 0.075], ['ING-OIL', 0.003]]],
  ['DSH-DAL', [['ING-TOOR', 0.04], ['ING-TOMATO', 0.015], ['ING-ONION', 0.01], ['ING-OIL', 0.006], ['ING-SPICE', 0.002]]],
  ['DSH-CURD', [['ING-CURD', 0.1]]],
  ['DSH-KHEER', [['ING-MILK', 0.1], ['ING-RICE', 0.012], ['ING-SUGAR', 0.015]]],
  ['DSH-CHOLE', [['ING-CHANA', 0.06], ['ING-ONION', 0.03], ['ING-TOMATO', 0.03], ['ING-OIL', 0.01], ['ING-SPICE', 0.003]]],
  ['DSH-PANEER', [['ING-PANEER', 0.07], ['ING-TOMATO', 0.04], ['ING-ONION', 0.02], ['ING-OIL', 0.012], ['ING-MILK', 0.02], ['ING-SPICE', 0.003]]],
  ['DSH-MIXVEG', [['ING-MIXVEG', 0.12], ['ING-ONION', 0.02], ['ING-TOMATO', 0.02], ['ING-OIL', 0.01], ['ING-SPICE', 0.002]]],
  ['DSH-ALOOGOBI', [['ING-POTATO', 0.07], ['ING-CAULI', 0.07], ['ING-ONION', 0.01], ['ING-OIL', 0.01], ['ING-SPICE', 0.002]]],
  ['DSH-LAUKI', [['ING-LAUKI', 0.1], ['ING-CHANA', 0.03], ['ING-TOMATO', 0.015], ['ING-OIL', 0.008], ['ING-SPICE', 0.002]]],
];

export const RECIPES: RecipeLine[] = R.flatMap(([dishId, lines]) =>
  lines.map(([ingredientId, qtyPerPortion]) => ({ id: `RCP-${dishId.slice(4)}-${ingredientId.slice(4)}`, dishId, ingredientId, qtyPerPortion })));

// Weekly menu: main dish by weekday (0 = Sunday) and meal.
const W: Record<Meal, string[]> = {
  B: ['DSH-PARATHA', 'DSH-POHA', 'DSH-PARATHA', 'DSH-POHA', 'DSH-POHA', 'DSH-PARATHA', 'DSH-POHA'],
  L: ['DSH-CHOLE', 'DSH-MIXVEG', 'DSH-LAUKI', 'DSH-ALOOGOBI', 'DSH-CHOLE', 'DSH-MIXVEG', 'DSH-PANEER'],
  D: ['DSH-PANEER', 'DSH-ALOOGOBI', 'DSH-CHOLE', 'DSH-PANEER', 'DSH-LAUKI', 'DSH-ALOOGOBI', 'DSH-MIXVEG'],
};
export const MENU: MenuSlot[] = (['B', 'L', 'D'] as Meal[]).flatMap((meal) =>
  W[meal].map((mainDishId, weekday) => ({ id: `MENU-${meal}-${weekday}`, weekday, meal, mainDishId })));
