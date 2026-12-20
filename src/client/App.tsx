import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Role } from '../shared/types.ts';
import { can as canDo, type Permission } from '../shared/permissions.ts';
import { api, errorText, getRole, setRoleHeader } from './api.ts';
import { AppCtx, SimBadge, type Meta } from './ui.tsx';
import { dateLabel } from './format.ts';
import { Dashboard } from './pages/Dashboard.tsx';
import { ForecastPage } from './pages/Forecast.tsx';
import { PlanPage } from './pages/Plan.tsx';
import { InventoryPage } from './pages/Inventory.tsx';
import { WastePage } from './pages/Waste.tsx';
import { AlertsPage } from './pages/Alerts.tsx';
import { InsightsPage } from './pages/Insights.tsx';
import { DataPage } from './pages/Data.tsx';
import { SettingsPage } from './pages/Settings.tsx';

const NAV = [
  { id: 'dashboard', label: 'Dashboard', icon: '▦' },
  { id: 'forecast', label: 'Forecast', icon: '↗' },
  { id: 'plan', label: 'Production plan', icon: '☰' },
  { id: 'inventory', label: 'Inventory & orders', icon: '▤' },
  { id: 'waste', label: 'Waste', icon: '♻' },
  { id: 'alerts', label: 'Alerts', icon: '⚑' },
  { id: 'insights', label: 'Insights', icon: '✦' },
  { id: 'data', label: 'Data', icon: '⛁' },
  { id: 'settings', label: 'Settings & about', icon: '⚙' },
] as const;

function parseHash(): { page: string; sub: string | null; params: URLSearchParams } {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  const [page, sub] = path.split('/');
  return { page: NAV.some((n) => n.id === page) ? page : 'dashboard', sub: sub || null, params: new URLSearchParams(query ?? '') };
}

interface Toast { id: number; msg: string; kind: 'ok' | 'error' | 'info' }

export function App() {
  const [route, setRoute] = useState(parseHash);
  const [meta, setMeta] = useState<Meta | null>(null);
  const [metaErr, setMetaErr] = useState<string | null>(null);
  const [role, setRoleState] = useState<Role>(getRole());
  const [version, setVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [alertCount, setAlertCount] = useState<number | null>(null);

  useEffect(() => {
    const on = () => { setRoute(parseHash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);

  useEffect(() => {
    api<Meta>('GET', '/api/meta').then(setMeta).catch((e) => setMetaErr(errorText(e)));
    api<{ acknowledged: boolean }[]>('GET', '/api/alerts').then((a) => setAlertCount(a.filter((x) => !x.acknowledged).length)).catch(() => setAlertCount(null));
  }, [version]);

  const toast = useCallback((msg: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 7000 : 3500);
  }, []);
  const setRole = useCallback((r: Role) => { setRoleHeader(r); setRoleState(r); setVersion((v) => v + 1); }, []);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  const ctx = useMemo(() => (meta ? { meta, role, setRole, toast, version, bump, can: (p: Permission) => canDo(role, p) } : null), [meta, role, setRole, toast, version, bump]);

  useEffect(() => {
    const n = NAV.find((x) => x.id === route.page);
    document.title = `${n?.label ?? 'SmartStock AI'} · SmartStock AI (prototype)`;
  }, [route.page]);

  if (metaErr) return <div className="content"><div className="card"><h1>SmartStock AI</h1><p className="err">The API is not reachable: {metaErr}</p><p>Start the server with <code>npm run dev</code> and reload.</p></div></div>;
  if (!ctx || !meta) return <div className="content"><div className="skeleton" /></div>;

  const page = (() => {
    switch (route.page) {
      case 'forecast': return <ForecastPage />;
      case 'plan': return <PlanPage initialDate={route.params.get('date')} />;
      case 'inventory': return <InventoryPage sub={route.sub} />;
      case 'waste': return <WastePage />;
      case 'alerts': return <AlertsPage />;
      case 'insights': return <InsightsPage />;
      case 'data': return <DataPage sub={route.sub} />;
      case 'settings': return <SettingsPage />;
      default: return <Dashboard />;
    }
  })();

  return (
    <AppCtx.Provider value={ctx}>
      <a href="#main" className="sr-only">Skip to content</a>
      <div className="app">
        <nav className="side" aria-label="Main">
          <div className="brand"><div className="logo" aria-hidden="true">S</div><div>SmartStock AI<small>Kitchen demand &amp; inventory</small></div></div>
          <div className="nav">
            {NAV.map((n) => (
              <a key={n.id} href={`#/${n.id}`} className={route.page === n.id ? 'active' : ''} aria-current={route.page === n.id ? 'page' : undefined}>
                <span><span aria-hidden="true" style={{ display: 'inline-block', width: 20 }}>{n.icon}</span>{n.label}</span>
                {n.id === 'alerts' && alertCount ? <span className="count" aria-label={`${alertCount} open alerts`}>{alertCount}</span> : null}
              </a>
            ))}
          </div>
        </nav>
        <div className="main">
          <header className="top">
            <strong>{meta.site}</strong>
            <SimBadge />
            <span className="muted small">Demo date: {dateLabel(meta.today)}</span>
            <div className="spacer" />
            <label className="row small" style={{ gap: 6 }}>
              <span className="muted">Simulated role</span>
              <select value={role} onChange={(e) => { setRole(e.target.value as Role); toast(`Now acting as ${meta.roleLabels[e.target.value as Role]} (simulated)`); }} aria-label="Simulated role">
                {meta.roles.map((r) => <option key={r} value={r}>{meta.roleLabels[r]}</option>)}
              </select>
            </label>
            <span className="badge b-grey" title={`Insights: ${meta.adapters.insights}; classifier: ${meta.adapters.classifier}; store: ${meta.adapters.store}`}>Offline adapters</span>
          </header>
          <main className="content" id="main">{page}</main>
        </div>
      </div>
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'error' ? 'alert' : 'status'}>{t.msg}</div>)}
      </div>
    </AppCtx.Provider>
  );
}
