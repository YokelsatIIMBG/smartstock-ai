// Zod schemas shared by the API and the client (one source of validation rules).
import { z } from 'zod';
import { isIsoDate } from './dates.ts';

export const isoDate = z.string().refine(isIsoDate, 'Must be a valid date (YYYY-MM-DD)');
export const meal = z.enum(['B', 'L', 'D']);
export const dayType = z.enum(['normal', 'exam', 'holiday', 'event', 'vacation']);
export const wasteReason = z.enum(['overproduction', 'plate', 'spoilage', 'prep', 'other']);
const name = z.string().trim().min(2, 'At least 2 characters').max(80, 'At most 80 characters');
const idRef = z.string().trim().min(1, 'Required').max(40);
const reason = z.string().trim().min(3, 'Give a reason (at least 3 characters)').max(200);

export const supplierSchema = z.strictObject({
  id: z.string().optional(), name, category: z.string().trim().max(60).default(''),
  phone: z.string().trim().regex(/^[+\d][\d\s-]{5,19}$/, 'Phone: digits, spaces, + or - (6–20 chars)'),
  cutoffTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Time as HH:MM'),
});

export const ingredientSchema = z.strictObject({
  id: z.string().optional(), name, unit: z.enum(['kg', 'l', 'pcs']),
  costPerUnit: z.coerce.number().positive('Must be > 0').max(100000),
  shelfLifeDays: z.coerce.number().int().min(1).max(3650),
  packSize: z.coerce.number().positive().max(10000),
  supplierId: idRef, leadTimeDays: z.coerce.number().int().min(0).max(30),
  storage: z.enum(['dry', 'chilled', 'frozen']),
});

export const dishSchema = z.strictObject({
  id: z.string().optional(), name, role: z.enum(['main', 'fixed']),
  meals: z.array(meal).min(1, 'Choose at least one meal'),
  portionG: z.coerce.number().positive().max(2000), takeRate: z.coerce.number().gt(0).max(1, 'Take rate is a share between 0 and 1'),
});

export const recipeSchema = z.strictObject({
  id: z.string().optional(), dishId: idRef, ingredientId: idRef, qtyPerPortion: z.coerce.number().positive().max(10),
});

export const menuSchema = z.strictObject({
  id: z.string().optional(), weekday: z.coerce.number().int().min(0).max(6), meal, mainDishId: idRef,
});

export const calendarSchema = z.strictObject({
  id: z.string().optional(), date: isoDate, dayType, enrolled: z.coerce.number().int().min(0).max(100000), note: z.string().trim().max(120).default(''),
});

export const recordSchema = z.strictObject({
  date: isoDate, meal, mainDishId: idRef,
  actualCovers: z.coerce.number().int().min(0).max(100000),
  shortfallCovers: z.coerce.number().int().min(0).max(100000).default(0),
  dishes: z.array(z.strictObject({ dishId: idRef, preparedKg: z.coerce.number().min(0).max(5000) })).min(1),
});

export const wasteSchema = z.strictObject({
  date: isoDate, meal, dishId: z.string().nullable().default(null), ingredientId: z.string().nullable().default(null),
  kg: z.coerce.number().gt(0, 'Quantity must be more than 0').max(2000, 'Quantity above 2,000 looks like an entry error'),
  reason: wasteReason, note: z.string().trim().max(200).default(''),
});

export const receiveSchema = z.strictObject({
  ingredientId: idRef, qty: z.coerce.number().positive().max(100000), expiryDate: isoDate,
  costPerUnit: z.coerce.number().positive().max(100000), poId: z.string().nullable().default(null),
});

export const adjustSchema = z.strictObject({ lotId: idRef, qtyDelta: z.coerce.number().refine((x) => x !== 0, 'Change cannot be 0'), reason });

export const poCreateSchema = z.strictObject({
  supplierId: idRef, note: z.string().trim().max(200).default(''),
  lines: z.array(z.strictObject({ ingredientId: idRef, qty: z.coerce.number().positive().max(100000), unitCost: z.coerce.number().positive().max(100000) })).min(1, 'Add at least one line'),
});

export const planApproveSchema = z.strictObject({
  date: isoDate, meal,
  overrides: z.array(z.strictObject({ dishId: idRef, kg: z.coerce.number().min(0).max(5000), reason })).default([]),
});

export const settingsSchema = z.strictObject({
  siteName: name.optional(), enrolled: z.coerce.number().int().min(1).max(100000).optional(),
  cu: z.coerce.number().min(0).max(10000).optional(), co: z.coerce.number().min(0).max(10000).optional(),
  reviewPeriodDays: z.coerce.number().int().min(1).max(30).optional(), horizonDays: z.coerce.number().int().min(7).max(28).optional(),
  trainingWindowDays: z.coerce.number().int().min(28).max(365).optional(), spikeThresholdPct: z.coerce.number().min(5).max(100).optional(),
  wasteAnomalyMultiplier: z.coerce.number().min(1.2).max(10).optional(),
});

export const importSchema = z.strictObject({ csv: z.string().min(1).max(2_000_000), commit: z.boolean().default(false) });

export const ENTITY_SCHEMAS = {
  suppliers: supplierSchema, ingredients: ingredientSchema, dishes: dishSchema,
  recipes: recipeSchema, menu: menuSchema, calendar: calendarSchema,
} as const;
export type EntityName = keyof typeof ENTITY_SCHEMAS;
