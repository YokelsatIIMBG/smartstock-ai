import type { Role } from '../shared/types.ts';

export class ApiError extends Error {
  constructor(public status: number, message: string, public issues: { path: string; message: string }[] = []) { super(message); }
}

let currentRole: Role = (sessionStorage.getItem('smartstock-role') as Role) || 'manager';
export const getRole = () => currentRole;
export function setRoleHeader(r: Role) { currentRole = r; sessionStorage.setItem('smartstock-role', r); }

export async function api<T>(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json', 'X-Role': currentRole },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, data.issues ?? []);
  return data as T;
}

/** Map validation issues to { field: message } for inline form errors. */
export function fieldErrors(e: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (e instanceof ApiError) for (const i of e.issues) out[i.path || '_'] = out[i.path || '_'] ?? i.message;
  return out;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.issues.length ? `${e.message}: ${e.issues.map((i) => `${i.path ? i.path + ': ' : ''}${i.message}`).join('; ')}` : e.message;
  return e instanceof Error ? e.message : String(e);
}
