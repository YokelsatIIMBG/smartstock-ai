// Entry for the browser-only demo: the real API (src/server/app.ts) runs in the page, and fetch('/api/...')
// is answered by it instead of a server. CSV export links save through the page's downloads capability.
import { createApp } from '../server/app.ts';
import { JsonFileStore } from './browser-store.ts';
import type { MiniApp } from './mini-express.ts';

const store = new JsonFileStore();
const app = createApp(store as never, { storeLabel: 'this browser only (demo)' }) as unknown as MiniApp;

const isApi = (u: string) => { try { return new URL(u, location.href).pathname.startsWith('/api/') || u.startsWith('/api/'); } catch { return false; } };
const apiPath = (u: string) => (u.startsWith('/api/') ? u : (() => { const x = new URL(u, location.href); return x.pathname + x.search; })());

const realFetch = window.fetch.bind(window);
window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!url.startsWith('/api/')) return realFetch(input, init);
  const method = (init?.method ?? 'GET').toUpperCase();
  const headers: Record<string, string> = {};
  new Headers(init?.headers).forEach((v, k) => { headers[k] = v; });
  let body: unknown = undefined;
  if (typeof init?.body === 'string') {
    try { body = JSON.parse(init.body); } catch { return new Response(JSON.stringify({ error: 'Malformed JSON body' }), { status: 400 }); }
  }
  const r = app.handle(method, url, headers, body);
  return new Response(r.status === 204 ? null : r.body, { status: r.status, headers: r.headers });
};

// CSV export links: <a href="/api/export/..." download>. Build the file here and save it through the
// artifact's downloads capability when the viewer has it; otherwise say why nothing downloaded.
type Downloads = { save(o: { filename: string; data: Blob }): Promise<unknown> } | null;
let downloads: Promise<Downloads> | null = null;
const getDownloads = () => (downloads ??= (async () => {
  const c = (window as unknown as { claude?: { use(n: string): Promise<unknown> } }).claude;
  return c ? ((await c.use('downloads')) as Downloads) : null;
})());

document.addEventListener('click', (e) => {
  const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a) return;
  const href = a.getAttribute('href') ?? '';
  if (!isApi(href)) return;
  e.preventDefault();
  const role = sessionStorage.getItem('smartstock-role') || 'manager';
  const r = app.handle('GET', apiPath(href), { 'X-Role': role }, undefined);
  const name = /filename="([^"]+)"/.exec(r.headers['content-disposition'] ?? '')?.[1] ?? 'smartstock_export_SIMULATED.csv';
  void getDownloads().then(async (d) => {
    if (!d) { alert('CSV export is not available in this view of the demo. Every table is visible on screen.'); return; }
    try { await d.save({ filename: name, data: new Blob([r.body], { type: 'text/csv' }) }); } catch { /* declined */ }
  });
}, true);

await import('../client/main.tsx');
