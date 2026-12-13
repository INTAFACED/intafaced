import { staffAreaSchema } from '@intafaced/contracts/identity-staff';
import type { ModuleId } from './modules';

export type StaffArea = (typeof staffAreaSchema.options)[number];

export type OperatorAccess = { readonly kind: 'founder' } | { readonly kind: 'staff'; readonly readAreas: readonly StaffArea[] };

const STAFF_TEST_ENV = 'local' as const;

const MODULE_STAFF_AREA: Readonly<Record<ModuleId, StaffArea>> = {
  crm: 'accounts',
  accounts: 'accounts',
  support: 'accounts',
  killswitches: 'flags',
  launch: 'settings',
  jurisdiction: 'settings',
  tools: 'settings',
  notify: 'settings',
  'academy-ops': 'settings',
  'more-ops': 'settings',
  ledger: 'ledger',
  'custody-ops': 'ledger',
  merchants: 'payments',
  'bank-ops': 'payments',
  'pay-ops': 'payments',
  'p2p-ops': 'trading',
  'protocol-ops': 'trading',
  tradeops: 'trading',
  'identity-ops': 'authentication',
};

const AREAS: ReadonlySet<string> = new Set(staffAreaSchema.options);

function payloadOf(token: string): Record<string, unknown> | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1]!.replace(/-/g, '+').replace(/_/g, '/');
    const bytes = Uint8Array.from(atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function staffReadAreasOf(accessToken: string): StaffArea[] {
  const claims = payloadOf(accessToken);
  if (!claims || claims.staffEnv !== STAFF_TEST_ENV || !Array.isArray(claims.staffPermissions)) return [];
  const entries = claims.staffPermissions;
  const read: StaffArea[] = [];
  for (const entry of entries) {
    if (typeof entry !== 'string') return [];
    const [area, verb, ...rest] = entry.split(':');
    if (rest.length > 0 || area === undefined || verb === undefined || !AREAS.has(area)) return [];
    if (verb === 'read' && !read.includes(area as StaffArea)) read.push(area as StaffArea);
  }
  return read;
}

export function modulesFor(access: OperatorAccess, enabled: readonly ModuleId[]): ModuleId[] {
  if (access.kind === 'founder') return [...enabled];
  return enabled.filter((id) => access.readAreas.includes(MODULE_STAFF_AREA[id]));
}
