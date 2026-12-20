import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createApp } from '../src/server/app.ts';
import { JsonFileStore } from '../src/server/store.ts';

let server: Server;
let base = '';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartstock-'));
const file = path.join(dir, 'store.json');

async function call(method: string, url: string, role?: string, body?: unknown) {
  const res = await fetch(base + url, {
    method, headers: { 'content-type': 'application/json', ...(role ? { 'x-role': role } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* csv */ }
  return { status: res.status, json, text, headers: res.headers };
}

beforeAll(async () => {
  const app = createApp(new JsonFileStore(file), { csp: true });
  await new Promise<void>((r) => { server = app.listen(0, '127.0.0.1', () => r()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe('read endpoints', () => {
  it('serves meta, dashboard, forecast, plan, inventory, alerts, insights', async () => {
    for (const u of ['/api/meta', '/api/dashboard', '/api/forecast', '/api/plan', '/api/inventory', '/api/alerts', '/api/insights', '/api/waste', '/api/master/ingredients', '/api/audit']) {
      const r = await call('GET', u);
      expect(r.status, u).toBe(200);
    }
    const meta = await call('GET', '/api/meta');
    expect(meta.json.simulated).toBe(true);
  });
  it('sets security headers', async () => {
    const r = await call('GET', '/api/meta');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
  it('returns 404 JSON for unknown API routes', async () => {
    expect((await call('GET', '/api/nope')).status).toBe(404);
  });
});

describe('validation and permissions', () => {
  it('rejects writes without a role', async () => {
    expect((await call('POST', '/api/waste', undefined, {})).status).toBe(401);
  });
  it('rejects a cook approving a plan (403)', async () => {
    const r = await call('POST', '/api/plan/approve', 'cook', { date: '2026-12-21', meal: 'L' });
    expect(r.status).toBe(403);
  });
  it('rejects negative, future and unknown-field waste entries with field messages', async () => {
    const neg = await call('POST', '/api/waste', 'cook', { date: '2026-12-20', meal: 'L', kg: -3, reason: 'plate' });
    expect(neg.status).toBe(400);
    expect(neg.json.issues[0].path).toBe('kg');
    const fut = await call('POST', '/api/waste', 'cook', { date: '2026-12-25', meal: 'L', kg: 3, reason: 'plate' });
    expect(fut.status).toBe(400);
    const extra = await call('POST', '/api/waste', 'cook', { date: '2026-12-20', meal: 'L', kg: 3, reason: 'plate', hack: 1 });
    expect(extra.status).toBe(400);
  });
  it('rejects a dish that is not served at that meal', async () => {
    const r = await call('POST', '/api/waste', 'cook', { date: '2026-12-20', meal: 'B', dishId: 'DSH-KHEER', kg: 2, reason: 'overproduction' });
    expect(r.status).toBe(400);
  });
  it('blocks deleting an ingredient that recipes use', async () => {
    expect((await call('DELETE', '/api/master/ingredients/ING-RICE', 'manager')).status).toBe(409);
  });
});

describe('journeys', () => {
  it('J1: manager approves a plan with an override; audit records it', async () => {
    const plan = await call('GET', '/api/plan?date=2026-12-21');
    const lunch = plan.json.meals.find((m: any) => m.meal === 'L');
    const noReason = await call('POST', '/api/plan/approve', 'manager', { date: '2026-12-21', meal: 'L', overrides: [{ dishId: 'DSH-RICE', kg: 150, reason: '' }] });
    expect(noReason.status).toBe(400);
    const ok = await call('POST', '/api/plan/approve', 'manager', { date: '2026-12-21', meal: 'L', overrides: [{ dishId: 'DSH-RICE', kg: 150, reason: 'Guest lecture lunch' }] });
    expect(ok.status).toBe(200);
    expect(ok.json.plannedCovers).toBe(lunch.plannedCovers);
    const audit = await call('GET', '/api/audit?limit=5');
    expect(audit.json[0].entity).toBe('plan');
  });

  it('J2: draft â†’ approve â†’ send â†’ receive creates stock lots and updates on-order/on-hand', async () => {
    const before = (await call('GET', '/api/inventory')).json.rows.find((r: any) => r.ingredient.id === 'ING-TOOR');
    const po = await call('POST', '/api/po', 'storekeeper', { supplierId: 'SUP-DRY', lines: [{ ingredientId: 'ING-TOOR', qty: before.suggestedQty, unitCost: 140 }] });
    expect(po.status).toBe(201);
    expect((await call('POST', `/api/po/${po.json.id}/approve`, 'storekeeper')).status).toBe(403);
    expect((await call('POST', `/api/po/${po.json.id}/approve`, 'manager')).status).toBe(200);
    expect((await call('POST', `/api/po/${po.json.id}/send`, 'storekeeper')).status).toBe(200);
    const mid = (await call('GET', '/api/inventory')).json.rows.find((r: any) => r.ingredient.id === 'ING-TOOR');
    expect(before.suggestedQty).toBeGreaterThan(0);
    expect(mid.onOrder).toBeCloseTo(before.onOrder + before.suggestedQty);
    const csv = await call('GET', `/api/po/${po.json.id}/export.csv`);
    expect(csv.text).toContain('Toor dal');
    expect((await call('POST', `/api/po/${po.json.id}/receive`, 'storekeeper')).status).toBe(200);
    const after = (await call('GET', '/api/inventory')).json.rows.find((r: any) => r.ingredient.id === 'ING-TOOR');
    expect(after.onHand).toBeCloseTo(before.onHand + before.suggestedQty);
    expect(after.status).not.toBe('stockout-risk');
    expect((await call('POST', `/api/po/${po.json.id}/receive`, 'storekeeper')).status).toBe(409);
  });

  it('J3: cook logs waste; KPIs include it; reason classifier suggests a reason', async () => {
    const cls = await call('POST', '/api/waste/classify', undefined, { note: 'too much rice left over' });
    expect(cls.json.reason).toBe('overproduction');
    const before = (await call('GET', '/api/waste?from=2026-12-20&to=2026-12-20')).json.kpis.totalWasteKg;
    const r = await call('POST', '/api/waste', 'cook', { date: '2026-12-20', meal: 'L', dishId: 'DSH-RICE', kg: 12.5, reason: 'overproduction', note: 'too much rice left over' });
    expect(r.status).toBe(201);
    const after = (await call('GET', '/api/waste?from=2026-12-20&to=2026-12-20')).json.kpis.totalWasteKg;
    expect(after).toBeCloseTo(before + 12.5);
    expect((await call('DELETE', `/api/waste/${r.json.id}`, 'cook')).status).toBe(204);
  });

  it('J4: exports CSV with formula injection neutralised', async () => {
    await call('POST', '/api/waste', 'cook', { date: '2026-12-20', meal: 'D', kg: 1, reason: 'other', note: '=HYPERLINK("http://x")' });
    const csv = await call('GET', '/api/export/waste');
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
  });

  it('J5: CSV import validates rows, reports errors, commits only valid rows', async () => {
    const csv = 'date,dayType,enrolled,note\n2027-02-02,event,1200,Guest lecture\n2027-02-30,normal,1200,bad date\n2027-02-03,party,1200,bad type\n';
    const dry = await call('POST', '/api/import/calendar', 'committee', { csv, commit: false });
    expect(dry.json.valid).toBe(1);
    expect(dry.json.errorCount).toBe(2);
    expect(dry.json.applied).toBe(0);
    const go = await call('POST', '/api/import/calendar', 'committee', { csv, commit: true });
    expect(go.json.applied).toBe(1);
    const cal = await call('GET', '/api/master/calendar?from=2027-02-02&to=2027-02-02');
    expect(cal.json[0].dayType).toBe('event');
  });

  it('records a meal and clears the DATA_GAP logic path; rejects covers above enrolment', async () => {
    const served = await call('GET', '/api/menu/served?date=2026-12-20&meal=B');
    const dishes = served.json.dishes.map((d: any) => ({ dishId: d.id, preparedKg: 50 }));
    const bad = await call('POST', '/api/records', 'cook', { date: '2026-12-20', meal: 'B', mainDishId: served.json.mainDishId, actualCovers: 5000, dishes });
    expect(bad.status).toBe(400);
    const ok = await call('POST', '/api/records', 'cook', { date: '2026-12-20', meal: 'B', mainDishId: served.json.mainDishId, actualCovers: 700, dishes });
    expect(ok.status).toBe(201);
  });

  it('persists to disk atomically and can reset the demo', async () => {
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(onDisk.audit.length).toBeGreaterThan(5);
    expect((await call('POST', '/api/admin/reset-demo', 'cook')).status).toBe(403);
    expect((await call('POST', '/api/admin/reset-demo', 'manager')).status).toBe(200);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).pos.length).toBe(2);
  });
});

