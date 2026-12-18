import { FOUNDER_SESSION_SCOPE_ALLOWLIST, type Scope } from './scopes.js';
import {
  BUILTIN_STAFF_ROLE_MAPPINGS,
  builtinStaffRoleForAssignment,
  isStaffPermission,
  resolveStaffPermissions,
  staffPermissionsForEnv,
  type StaffAreaVerb,
  type StaffRole,
  type BuiltinStaffRoleMapping,
  type BuiltinStaffRoleName,
  type StaffPermission,
} from './staff-permissions.js';

export const STAFF_TEST_ROLE_NAMES = ['support', 'compliance', 'risk', 'finance'] as const;
export type StaffTestRoleName = (typeof STAFF_TEST_ROLE_NAMES)[number];

const BUILTIN_TEST_ROLES = ['support', 'compliance', 'finance'] as const satisfies readonly BuiltinStaffRoleName[];

export const STAFF_TEST_ROSTER_REFUSED = 'identity.staff_test_roster_refused' as const;
export const STAFF_TEST_ROSTER_INVALID = 'identity.staff_test_roster_invalid' as const;

export class StaffTestRosterError extends Error {
  readonly code: typeof STAFF_TEST_ROSTER_REFUSED | typeof STAFF_TEST_ROSTER_INVALID;
  constructor(code: typeof STAFF_TEST_ROSTER_REFUSED | typeof STAFF_TEST_ROSTER_INVALID, detail: string) {
    super(`${code}: ${detail}`);
    this.name = 'StaffTestRosterError';
    this.code = code;
  }
}

export type StaffTestRole = {
  readonly label: string;
  readonly sessionScopes: readonly Scope[];
  readonly allow: readonly StaffPermission[];
  readonly deny: readonly StaffPermission[];
};

export type StaffTestRoster = {
  readonly label: string;
  readonly roles: Readonly<Record<StaffTestRoleName, StaffTestRole>>;
  readonly members: readonly { readonly email: string; readonly role: StaffTestRoleName }[];
};

export function isStaffTestStack(appEnv: string | null | undefined): boolean {
  return appEnv === 'dev' || appEnv === 'test';
}

const MEMBER_EMAIL = /^[a-z0-9][a-z0-9._-]{0,62}@local-test\.invalid$/;
const isTestLabel = (value: unknown): value is string => typeof value === 'string' && /^TEST\b/.test(value.trim());
const invalid = (detail: string): never => {
  throw new StaffTestRosterError(STAFF_TEST_ROSTER_INVALID, detail);
};
const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);

function parseRole(name: StaffTestRoleName, raw: unknown): StaffTestRole {
  if (!isRecord(raw)) return invalid(`role ${name} is missing`);
  const extra = Object.keys(raw).filter((key) => !['label', 'sessionScopes', 'allow', 'deny'].includes(key));
  if (extra.length > 0) invalid(`role ${name} has unknown fields: ${extra.join(', ')}`);
  if (!isTestLabel(raw.label)) invalid(`role ${name} has no TEST label`);
  const list = (field: 'sessionScopes' | 'allow' | 'deny'): string[] => {
    const value = raw[field];
    if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) return invalid(`role ${name} ${field} is not a list of names`);
    if (new Set(value).size !== value.length) invalid(`role ${name} ${field} names something twice`);
    return value as string[];
  };
  const sessionScopes = list('sessionScopes');
  for (const scope of sessionScopes)
    if (!(FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(scope))
      invalid(`role ${name} may not grant the session scope ${scope.slice(0, 40)}`);
  const permissions = (field: 'allow' | 'deny'): StaffPermission[] => {
    const value = list(field);
    for (const p of value) {
      if (!isStaffPermission(p)) invalid(`role ${name} ${field} holds ${p.slice(0, 60)}, which is not a staff permission`);
      if (p.endsWith(':production')) invalid(`role ${name} ${field} names ${p}: a TEST role never reaches production`);
    }
    return value as StaffPermission[];
  };
  return {
    label: (raw.label as string).trim(),
    sessionScopes: sessionScopes as Scope[],
    allow: permissions('allow'),
    deny: permissions('deny'),
  };
}

export function parseStaffTestRoster(raw: string | null | undefined, appEnv: string | null | undefined): StaffTestRoster | undefined {
  if (raw === undefined || raw === null || raw.trim() === '') return undefined;
  if (!isStaffTestStack(appEnv))
    throw new StaffTestRosterError(
      STAFF_TEST_ROSTER_REFUSED,
      'a TEST staff roster is read only when APP_ENV is exactly dev or test; production keeps the owner roster blank',
    );
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return invalid('the roster is not JSON');
  }
  if (!isRecord(json)) return invalid('the roster is not an object');
  const extra = Object.keys(json).filter((key) => !['label', 'roles', 'members'].includes(key));
  if (extra.length > 0) invalid(`the roster has unknown fields: ${extra.join(', ')}`);
  if (!isTestLabel(json.label)) invalid('the roster has no TEST label');
  if (!isRecord(json.roles)) return invalid('the roster has no roles');
  const unknownRoles = Object.keys(json.roles).filter((key) => !(STAFF_TEST_ROLE_NAMES as readonly string[]).includes(key));
  if (unknownRoles.length > 0) invalid(`the roster names roles outside ${STAFF_TEST_ROLE_NAMES.join(', ')}: ${unknownRoles.join(', ')}`);
  const roles = Object.fromEntries(
    STAFF_TEST_ROLE_NAMES.map((name) => [name, parseRole(name, (json.roles as Record<string, unknown>)[name])]),
  ) as Record<StaffTestRoleName, StaffTestRole>;
  if (!Array.isArray(json.members)) return invalid('the roster has no members list');
  const seen = new Set<string>();
  const members = json.members.map((entry: unknown) => {
    if (!isRecord(entry) || Object.keys(entry).sort().join(',') !== 'email,role') return invalid('a member is not { email, role }');
    const email = typeof entry.email === 'string' ? entry.email : '';
    if (!MEMBER_EMAIL.test(email)) invalid(`member ${email.slice(0, 60)} is not a lower-case address on local-test.invalid`);
    if (seen.has(email)) invalid(`member ${email} is listed twice`);
    seen.add(email);
    if (!(STAFF_TEST_ROLE_NAMES as readonly unknown[]).includes(entry.role)) invalid(`member ${email} has no TEST role`);
    return { email, role: entry.role as StaffTestRoleName };
  });
  return { label: (json.label as string).trim(), roles, members };
}

export function staffRoleMappingsFor(
  roster: StaffTestRoster | undefined,
): Readonly<Record<BuiltinStaffRoleName, BuiltinStaffRoleMapping | null>> {
  if (roster === undefined) return BUILTIN_STAFF_ROLE_MAPPINGS;
  const out: Record<BuiltinStaffRoleName, BuiltinStaffRoleMapping | null> = { ...BUILTIN_STAFF_ROLE_MAPPINGS };
  for (const name of BUILTIN_TEST_ROLES) out[name] = { allow: roster.roles[name].allow, deny: roster.roles[name].deny };
  return out;
}

export function staffTestRoleFor(roster: StaffTestRoster | undefined, email: string | null | undefined): StaffTestRoleName | null {
  if (roster === undefined || typeof email !== 'string') return null;
  const wanted = email.trim().toLowerCase();
  return roster.members.find((member) => member.email === wanted)?.role ?? null;
}

export function scopesForStaffTestSession(
  base: readonly Scope[],
  opts: {
    readonly roster: StaffTestRoster | undefined;
    readonly role: StaffTestRoleName | null;
    readonly mfa: boolean;
    readonly apiKey?: boolean;
    readonly subAccount?: boolean;
  },
): Scope[] {
  const out = [...base];
  if (opts.roster === undefined || opts.role === null || !opts.mfa || opts.apiKey === true || opts.subAccount === true) return out;
  for (const scope of opts.roster.roles[opts.role].sessionScopes) {
    if (!(FOUNDER_SESSION_SCOPE_ALLOWLIST as readonly string[]).includes(scope)) continue;
    if (!out.includes(scope)) out.push(scope);
  }
  return out;
}

export const STAFF_TEST_ENV = 'local' as const;

export function staffTestRoleOf(roster: StaffTestRoster, name: StaffTestRoleName): StaffRole {
  if (name === 'risk')
    return { id: 'test:risk', name: 'risk', kind: 'custom', allow: roster.roles.risk.allow, deny: roster.roles.risk.deny };
  return builtinStaffRoleForAssignment(name, staffRoleMappingsFor(roster));
}

export function staffTestClaim(
  roster: StaffTestRoster | undefined,
  role: StaffTestRoleName | null,
): { readonly staffPermissions: StaffAreaVerb[]; readonly staffEnv: typeof STAFF_TEST_ENV } | undefined {
  if (roster === undefined || role === null) return undefined;
  const staffPermissions = staffPermissionsForEnv(resolveStaffPermissions([staffTestRoleOf(roster, role)]), STAFF_TEST_ENV);
  return staffPermissions.length > 0 ? { staffPermissions, staffEnv: STAFF_TEST_ENV } : undefined;
}
