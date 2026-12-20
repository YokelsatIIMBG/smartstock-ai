import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Role } from '../shared/types.ts';
import { can, type Permission } from '../shared/permissions.ts';
import { api, errorText } from './api.ts';

export interface Meta {
  today: string; simulated: boolean; description: string; seed: number; site: string; enrolled: number;
  roles: Role[]; roleLabels: Record<Role, string>; adapters: Record<string, string>; lastRecordDate: string | null;
  lookups: {
    dishes: { id: string; name: string; meals: ('B' | 'L' | 'D')[]; role: 'main' | 'fixed'; portionG: number; takeRate: number }[];
    ingredients: { id: string; name: string; unit: string; costPerUnit: number; shelfLifeDays: number; supplierId: string; packSize: number }[];
    suppliers: { id: string; name: string; cutoffTime: string }[];
  };
}

interface AppState {
  meta: Meta; role: Role; setRole: (r: Role) => void;
  toast: (msg: string, kind?: 'ok' | 'error' | 'info') => void;
  version: number; bump: () => void; can: (p: Permission) => boolean;
}
export const AppCtx = createContext<AppState | null>(null);
export function useApp(): AppState {
  const v = useContext(AppCtx);
  if (!v) throw new Error('AppCtx missing');
  return v;
}

/** GET a resource; refetches when the URL, the role or the data version changes. */
export function useApi<T>(url: string | null) {
  const { version } = useApp();
  const [state, setState] = useState<{ data: T | null; error: string | null; loading: boolean }>({ data: null, error: null, loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    api<T>('GET', url)
      .then((data) => { if (live) setState({ data, error: null, loading: false }); })
      .catch((e) => { if (live) setState({ data: null, error: errorText(e), loading: false }); });
    return () => { live = false; };
  }, [url, version, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { ...state, reload };
}

/** Run a mutation with toast feedback; bumps the data version so every view refreshes. */
export function useAction() {
  const { toast, bump } = useApp();
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (ok) toast(ok, 'ok');
      bump();
      return r;
    } catch (e) {
      toast(errorText(e), 'error');
      throw e;
    } finally {
      setBusy(false);
    }
  }, [toast, bump]);
  return { run, busy };
}

export function Loading({ error, onRetry }: { error?: string | null; onRetry?: () => void }) {
  if (error) {
    return (
      <div className="card"><p className="err">Could not load: {error}</p>{onRetry && <button onClick={onRetry}>Retry</button>}</div>
    );
  }
  return <div className="grid g3"><div className="skeleton" /><div className="skeleton" /><div className="skeleton" /></div>;
}

export function PageHead({ title, sub, children }: { title: string; sub?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div><h1>{title}</h1>{sub && <p className="muted">{sub}</p>}</div>
      <div className="spacer" />
      <div className="row no-print">{children}</div>
    </div>
  );
}

export function Seg<T extends string | number>({ value, options, onChange, label }: { value: T; options: { v: T; l: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={String(o.v)} className={o.v === value ? 'on' : ''} aria-pressed={o.v === value} onClick={() => onChange(o.v)}>{o.l}</button>
      ))}
    </div>
  );
}

export function Field({ label, error, children, hint }: { label: string; error?: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      {label}
      {children}
      {hint && !error && <span className="muted small" style={{ fontWeight: 400 }}>{hint}</span>}
      {error && <span className="err" role="alert">{error}</span>}
    </label>
  );
}

export function Modal({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input, select, textarea, button');
    first?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus(); };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="row" style={{ marginBottom: 12 }}><h2 style={{ margin: 0 }}>{title}</h2><div className="spacer" /><button className="ghost" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
        {footer && <div className="row" style={{ justifyContent: 'flex-end', marginTop: 16 }}>{footer}</div>}
      </div>
    </div>
  );
}

export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <>
      <div className="drawer-overlay" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <div className="row" style={{ marginBottom: 12 }}><h2 style={{ margin: 0 }}>{title}</h2><div className="spacer" /><button className="ghost" aria-label="Close" onClick={onClose}>✕</button></div>
        {children}
      </aside>
    </>
  );
}

export function Confirm({ title, text, confirmLabel, danger, onConfirm, onClose }: { title: string; text: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className={danger ? 'danger' : 'primary'} onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button></>}>
      <div>{text}</div>
    </Modal>
  );
}

/** A button that is disabled, with a reason, when the simulated role lacks the permission. */
export function PermButton({ perm, children, className, onClick, disabled, title }: { perm: Permission; children: ReactNode; className?: string; onClick: () => void; disabled?: boolean; title?: string }) {
  const app = useApp();
  const ok = app.can(perm);
  return (
    <button className={className} onClick={onClick} disabled={!ok || disabled}
      title={!ok ? `Not allowed for the ${app.meta.roleLabels[app.role]} role` : title}>
      {children}
    </button>
  );
}

export function SimBadge() {
  return <span className="badge b-sim" title="All data in this prototype is simulated. It does not describe a real canteen.">SIMULATED DATA</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export type Col<T> = { key: string; label: string; num?: boolean; render?: (r: T) => ReactNode; sort?: (r: T) => string | number };

export function DataTable<T>({ rows, cols, rowKey, empty, onRow, max }: { rows: T[]; cols: Col<T>[]; rowKey: (r: T) => string; empty?: string; onRow?: (r: T) => void; max?: number }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [limit, setLimit] = useState(max ?? 50);
  let shown = rows;
  if (sort) {
    const col = cols.find((c) => c.key === sort.key);
    const f = col?.sort ?? ((r: T) => (r as Record<string, unknown>)[sort.key] as string | number);
    shown = [...rows].sort((a, b) => { const x = f(a); const y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir; });
  }
  if (!rows.length) return <Empty>{empty ?? 'No rows.'}</Empty>;
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((c) => (
              <th key={c.key} className={`${c.num ? 'num ' : ''}sortable`} aria-sort={sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}
                onClick={() => setSort((s) => (s?.key === c.key ? { key: c.key, dir: s.dir === 1 ? -1 : 1 } : { key: c.key, dir: 1 }))}>
                {c.label}{sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.slice(0, limit).map((r) => (
            <tr key={rowKey(r)} onClick={onRow ? () => onRow(r) : undefined} style={onRow ? { cursor: 'pointer' } : undefined}>
              {cols.map((c) => <td key={c.key} className={c.num ? 'num' : ''}>{c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? '')}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length > limit && <div className="row" style={{ justifyContent: 'center', padding: 8 }}><button className="small" onClick={() => setLimit((l) => l + 100)}>Show more ({shown.length - limit} more)</button></div>}
    </div>
  );
}

export const SEV_CLASS = { high: 'b-high', medium: 'b-medium', info: 'b-info' } as const;
export const STATUS_BADGE: Record<string, [string, string]> = {
  ok: ['b-ok', 'OK'], reorder: ['b-medium', 'Reorder'], 'stockout-risk': ['b-high', 'Stock-out risk'], 'expiry-risk': ['b-purple', 'Expiry risk'],
  draft: ['b-grey', 'Draft'], approved: ['b-info', 'Approved'], sent: ['b-teal', 'Sent'], received: ['b-ok', 'Received'], cancelled: ['b-grey', 'Cancelled'],
};
export function StatusBadge({ s }: { s: string }) {
  const [c, l] = STATUS_BADGE[s] ?? ['b-grey', s];
  return <span className={`badge ${c}`}>{l}</span>;
}

/** Re-export for pages. */
export { can };
