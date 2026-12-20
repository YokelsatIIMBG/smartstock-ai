// Browser stand-in for JsonFileStore (src/server/store.ts): same interface, data kept in this browser.
// Saved to localStorage when it fits, so a visitor's changes survive a reload; nothing leaves the browser.
import type { AuditEntry, Role, StoreData } from '../shared/types.ts';
import { generateStore } from '../data/generate.ts';
import { buildContext, type EngineContext } from '../engine/context.ts';

const KEY = 'smartstock-demo-store-v1';

export class JsonFileStore {
  data!: StoreData;
  rev = 0;
  private ctx: { rev: number; value: EngineContext } | null = null;

  constructor(_file?: string) { this.load(); }

  load() {
    let saved: StoreData | null = null;
    try { const s = localStorage.getItem(KEY); if (s) saved = JSON.parse(s) as StoreData; } catch { saved = null; }
    this.data = saved ?? generateStore();
    this.rev++;
  }

  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* storage full or blocked: keep in memory only */ }
  }

  context(): EngineContext {
    if (!this.ctx || this.ctx.rev !== this.rev) this.ctx = { rev: this.rev, value: buildContext(this.data) };
    return this.ctx.value;
  }

  mutate<T>(role: Role, action: string, entity: string, summary: string, fn: (d: StoreData) => T): T {
    const result = fn(this.data);
    const entry: AuditEntry = { id: nextId('AUD', this.data.audit, 6), ts: new Date().toISOString(), role, action, entity, summary };
    this.data.audit.push(entry);
    this.rev++;
    this.save();
    return result;
  }

  reset(role: Role) {
    this.data = generateStore();
    this.data.audit.push({ id: nextId('AUD', this.data.audit, 6), ts: new Date().toISOString(), role, action: 'reset', entity: 'store', summary: 'Demo data reset to the simulated seed' });
    this.rev++;
    this.save();
  }
}

export function nextId(prefix: string, items: { id: string }[], width = 4): string {
  let max = 0;
  for (const i of items) {
    const m = i.id.match(/(\d+)$/);
    if (i.id.startsWith(prefix) && m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}-${String(max + 1).padStart(width, '0')}`;
}
