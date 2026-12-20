// Domain types for SmartStock AI (see research/stage6_solution_design.md §A5).
// All demo data is SIMULATED; nothing here represents a real canteen.

export type Meal = 'B' | 'L' | 'D';
export const MEALS: Meal[] = ['B', 'L', 'D'];
export const MEAL_NAMES: Record<Meal, string> = { B: 'Breakfast', L: 'Lunch', D: 'Dinner' };

export type DayType = 'normal' | 'exam' | 'holiday' | 'event' | 'vacation';
export const DAY_TYPES: DayType[] = ['normal', 'exam', 'holiday', 'event', 'vacation'];

export type Role = 'manager' | 'storekeeper' | 'cook' | 'committee';
export const ROLES: Role[] = ['manager', 'storekeeper', 'cook', 'committee'];

export type WasteReason = 'overproduction' | 'plate' | 'spoilage' | 'prep' | 'other';
export const WASTE_REASONS: WasteReason[] = ['overproduction', 'plate', 'spoilage', 'prep', 'other'];

export type Unit = 'kg' | 'l' | 'pcs';

export interface Supplier { id: string; name: string; phone: string; cutoffTime: string; category: string }

export interface Ingredient {
  id: string; name: string; unit: Unit; costPerUnit: number; shelfLifeDays: number;
  packSize: number; supplierId: string; leadTimeDays: number; storage: 'dry' | 'chilled' | 'frozen';
}

export interface Dish {
  id: string; name: string; meals: Meal[]; role: 'main' | 'fixed';
  portionG: number; takeRate: number;
}

export interface RecipeLine { id: string; dishId: string; ingredientId: string; qtyPerPortion: number }

export interface MenuSlot { id: string; weekday: number; meal: Meal; mainDishId: string }

export interface CalendarDay { id: string; date: string; dayType: DayType; enrolled: number; note: string }

export interface DishPrepared { dishId: string; preparedKg: number }

export interface MealRecord {
  id: string; date: string; meal: Meal; mainDishId: string; enrolled: number;
  actualCovers: number; cookedCovers: number; shortfallCovers: number; dishes: DishPrepared[];
}

export interface WasteEntry {
  id: string; date: string; meal: Meal; dishId: string | null; ingredientId: string | null;
  kg: number; reason: WasteReason; note: string; source: 'seed' | 'user';
}

export interface StockLot {
  id: string; ingredientId: string; qty: number; receivedDate: string; expiryDate: string; costPerUnit: number; poId: string | null;
}

export interface StockMovement {
  id: string; date: string; lotId: string | null; ingredientId: string;
  type: 'receive' | 'issue' | 'adjust' | 'expire'; qty: number; reason: string; role: Role | 'system';
}

export type PoStatus = 'draft' | 'approved' | 'sent' | 'received' | 'cancelled';
export interface PoLine { ingredientId: string; qty: number; unitCost: number }
export interface PurchaseOrder {
  id: string; supplierId: string; status: PoStatus; createdDate: string; expectedDate: string;
  lines: PoLine[]; createdBy: Role | 'system'; approvedBy: Role | null; note: string;
}

export interface PlanOverride { dishId: string; kg: number; reason: string }
export interface ApprovedPlan {
  id: string; date: string; meal: Meal; plannedCovers: number; approvedBy: Role; approvedAt: string;
  dishes: { dishId: string; kg: number }[]; overrides: PlanOverride[];
}

export interface Settings {
  siteName: string; enrolled: number;
  cu: number; co: number; reviewPeriodDays: number; horizonDays: number;
  trainingWindowDays: number; spikeThresholdPct: number; wasteAnomalyMultiplier: number;
}

export interface AuditEntry { id: string; ts: string; role: Role | 'system'; action: string; entity: string; summary: string }

export interface StoreData {
  version: number;
  meta: { simulated: true; seed: number; generatedAt: string; today: string; description: string };
  settings: Settings;
  suppliers: Supplier[];
  ingredients: Ingredient[];
  dishes: Dish[];
  recipes: RecipeLine[];
  menu: MenuSlot[];
  calendar: CalendarDay[];
  records: MealRecord[];
  waste: WasteEntry[];
  lots: StockLot[];
  movements: StockMovement[];
  pos: PurchaseOrder[];
  plans: ApprovedPlan[];
  acks: string[];
  audit: AuditEntry[];
}
