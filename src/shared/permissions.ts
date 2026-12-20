// Role permissions, enforced by the server and mirrored by the client to disable buttons.
// Roles are SIMULATED in the prototype (no real sign-in); production would use Microsoft Entra ID (Stage 5 T1).
import type { Role } from './types.ts';

export const PERMISSIONS = {
  'calendar:write': ['manager', 'committee'],
  'suppliers:write': ['manager', 'storekeeper'],
  'ingredients:write': ['manager', 'storekeeper'],
  'dishes:write': ['manager'],
  'recipes:write': ['manager'],
  'menu:write': ['manager'],
  'records:write': ['manager', 'cook'],
  'waste:write': ['manager', 'cook', 'storekeeper'],
  'inventory:write': ['manager', 'storekeeper'],
  'po:create': ['manager', 'storekeeper'],
  'po:approve': ['manager'],
  'po:send': ['manager', 'storekeeper'],
  'po:receive': ['manager', 'storekeeper'],
  'po:cancel': ['manager'],
  'plan:approve': ['manager'],
  'alerts:ack': ['manager', 'storekeeper'],
  'settings:write': ['manager'],
  'import:write': ['manager', 'committee'],
  'demo:reset': ['manager'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, p: Permission): boolean {
  return (PERMISSIONS[p] as readonly Role[]).includes(role);
}

export const ROLE_LABELS: Record<Role, string> = {
  manager: 'Kitchen manager', storekeeper: 'Storekeeper', cook: 'Cook / supervisor', committee: 'Mess committee',
};
