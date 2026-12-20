import type { Dish, Ingredient, Meal, MenuSlot, RecipeLine, StoreData } from '../shared/types.ts';
import { weekday } from '../shared/dates.ts';

/** Main dish scheduled by the weekly menu for a date and meal. */
export function mainDishFor(menu: MenuSlot[], date: string, meal: Meal): string | null {
  const wd = weekday(date);
  return menu.find((m) => m.weekday === wd && m.meal === meal)?.mainDishId ?? null;
}

/** Dishes served at a meal: the fixed dishes for that meal plus the day's main dish. */
export function dishesFor(dishes: Dish[], mainDishId: string | null, meal: Meal): Dish[] {
  return dishes.filter((d) => d.meals.includes(meal) && (d.role === 'fixed' || d.id === mainDishId));
}

/** Ingredient cost of one portion of a dish (₹). */
export function dishPortionCost(dishId: string, recipes: RecipeLine[], ingredients: Ingredient[]): number {
  let c = 0;
  for (const r of recipes) {
    if (r.dishId !== dishId) continue;
    const ing = ingredients.find((i) => i.id === r.ingredientId);
    if (ing) c += r.qtyPerPortion * ing.costPerUnit;
  }
  return c;
}

/** Ingredient cost per kg of a cooked dish (₹/kg), used to value leftovers. */
export function dishCostPerKg(dish: Dish, recipes: RecipeLine[], ingredients: Ingredient[]): number {
  return dishPortionCost(dish.id, recipes, ingredients) / (dish.portionG / 1000);
}

export function costMaps(s: Pick<StoreData, 'dishes' | 'recipes' | 'ingredients'>) {
  const perKg = new Map<string, number>();
  const perPortion = new Map<string, number>();
  for (const d of s.dishes) {
    perKg.set(d.id, dishCostPerKg(d, s.recipes, s.ingredients));
    perPortion.set(d.id, dishPortionCost(d.id, s.recipes, s.ingredients));
  }
  return { perKg, perPortion };
}
