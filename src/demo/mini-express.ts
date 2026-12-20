// Browser stand-in for the small part of Express that src/server/app.ts uses, so the demo build runs
// the real API handlers in the page. Only used by vite.demo.config.ts; the Node server uses Express.
type Handler = (req: DemoRequest, res: DemoResponse, next: (err?: unknown) => void) => void;
type ErrHandler = (err: unknown, req: DemoRequest, res: DemoResponse, next: (err?: unknown) => void) => void;

export interface DemoRequest {
  method: string; path: string; params: Record<string, string>; query: Record<string, string>;
  body: unknown; headers: Record<string, string>; header(name: string): string | undefined;
}
export interface DemoResult { status: number; headers: Record<string, string>; body: string }

export class DemoResponse {
  statusCode = 200; headers: Record<string, string> = {}; body = ''; ended = false;
  status(c: number) { this.statusCode = c; return this; }
  setHeader(k: string, v: string) { this.headers[k.toLowerCase()] = v; return this; }
  json(v: unknown) { this.headers['content-type'] = 'application/json'; this.body = JSON.stringify(v); this.ended = true; return this; }
  send(v: string) { this.body = v; this.ended = true; return this; }
  end() { this.ended = true; return this; }
  sendFile() { throw new Error('sendFile is not available in the browser demo'); }
}

interface Layer { method: string | null; prefix: string | null; re: RegExp | null; keys: string[]; fn: Handler | ErrHandler }

function compile(path: string) {
  const keys: string[] = [];
  const src = path.replace(/[.]/g, '\\.').replace(/:(\w+)/g, (_m, k: string) => { keys.push(k); return '([^/]+?)'; });
  return { re: new RegExp(`^${src}$`), keys };
}

export interface MiniApp {
  disable(k: string): void;
  use(a: string | Handler | ErrHandler, b?: Handler | ErrHandler): void;
  get(p: string, fn: Handler): void; post(p: string, fn: Handler): void; put(p: string, fn: Handler): void; delete(p: string, fn: Handler): void;
  listen(): never;
  handle(method: string, url: string, headers: Record<string, string>, body: unknown): DemoResult;
}

function express(): MiniApp {
  const stack: Layer[] = [];
  const route = (method: string) => (p: string, fn: Handler) => { const { re, keys } = compile(p); stack.push({ method, prefix: null, re, keys, fn }); };
  return {
    disable() {},
    use(a, b) { if (typeof a === 'string') stack.push({ method: null, prefix: a, re: null, keys: [], fn: b! }); else stack.push({ method: null, prefix: null, re: null, keys: [], fn: a }); },
    get: route('GET'), post: route('POST'), put: route('PUT'), delete: route('DELETE'),
    listen() { throw new Error('listen is not available in the browser demo'); },
    handle(method, url, headers, body) {
      const u = new URL(url, 'http://demo.local');
      const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
      const req: DemoRequest = {
        method, path: decodeURIComponent(u.pathname), params: {}, query: Object.fromEntries(u.searchParams), body, headers: lower,
        header: (n) => lower[n.toLowerCase()],
      };
      const res = new DemoResponse();
      let i = 0;
      const next = (err?: unknown): void => {
        while (i < stack.length && !res.ended) {
          const l = stack[i++];
          if (l.prefix && !(req.path === l.prefix || req.path.startsWith(l.prefix + '/'))) continue;
          if (l.method && l.method !== method) continue;
          if (l.re) {
            const m = req.path.match(l.re);
            if (!m) continue;
            req.params = Object.fromEntries(l.keys.map((k, j) => [k, decodeURIComponent(m[j + 1])]));
          }
          const isErr = l.fn.length === 4;
          if (err !== undefined && !isErr) continue;
          if (err === undefined && isErr) continue;
          try {
            if (isErr) (l.fn as ErrHandler)(err, req, res, next); else (l.fn as Handler)(req, res, next);
          } catch (e) { next(e); }
          return;
        }
      };
      next();
      if (!res.ended) return { status: 404, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ error: 'Not found' }) };
      return { status: res.statusCode, headers: res.headers, body: res.body };
    },
  };
}

express.json = (): Handler => (_req, _res, next) => next();
express.static = (): Handler => (_req, _res, next) => next();

export default express;
export type Request = DemoRequest;
export type Response = DemoResponse;
export type NextFunction = (err?: unknown) => void;
