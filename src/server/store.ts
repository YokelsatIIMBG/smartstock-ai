// JsonFileStore: the prototype's Store adapter. Atomic writes (temp file + rename).
// Production mapping (Stage 5 T1): SQL database in Fabric / OneLake behind the same interface.
import fs from 'node:fs';
import path from 'node:path';
import type { AuditEntry, Role, StoreData } from '../shared/types.ts';
import { generateStore } from '../data/generate.ts';
import { buildContext, type EngineContext } from '../engine/context.ts';

export class JsonFileStore {
  data!: StoreData;
  rev = 0;
  private ctx: { rev: number; value: EngineContext } | null = null;

  constructor(private file: string) {
    this.load();
  }

  load() {
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8')) as StoreData;
    } else {
      this.data = generateStore();
      this.save();
    }
    this.rev++;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  context(): EngineContext {
    if (!this.ctx || this.ctx.rev !== this.rev) this.ctx = { rev: this.rev, value: buildContext(this.data) };
    return this.ctx.value;
  }

  /** Apply a change, append an audit entry, persist atomically. */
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
