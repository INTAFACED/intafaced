export const STAFF_AREAS = [
  'staff',
  'accounts',
  'ledger',
  'payments',
  'cards',
  'trading',
  'documents',
  'flags',
  'tokens',
  'settings',
  'authentication',
] as const;
export type StaffArea = (typeof STAFF_AREAS)[number];

export const STAFF_VERBS = ['read', 'write', 'create', 'update', 'delete', 'approve', 'apply', 'skip'] as const;
export type StaffVerb = (typeof STAFF_VERBS)[number];

export const STAFF_ENVS = ['local', 'staging', 'production'] as const;
export type StaffEnv = (typeof STAFF_ENVS)[number];

export type StaffPermission = `staff:${StaffArea}:${StaffVerb}:${StaffEnv}`;

const AREA_SET: ReadonlySet<string> = new Set(STAFF_AREAS);
const VERB_SET: ReadonlySet<string> = new Set(STAFF_VERBS);
const ENV_SET: ReadonlySet<string> = new Set(STAFF_ENVS);

export function staffPermission(area: StaffArea, verb: StaffVerb, env: StaffEnv): StaffPermission {
  return `staff:${area}:${verb}:${env}`;
}

export function isStaffPermission(value: unknown): value is StaffPermission {
  if (typeof value !== 'string') return false;
  const parts = value.split(':');
  if (parts.length !== 4) return false;
  const [prefix, area, verb, env] = parts as [string, string, string, string];
  return prefix === 'staff' && AREA_SET.has(area) && VERB_SET.has(verb) && ENV_SET.has(env);
}

export const STAFF_PERMISSIONS: readonly StaffPermission[] = STAFF_AREAS.flatMap((area) =>
  STAFF_VERBS.flatMap((verb) => STAFF_ENVS.map((env) => staffPermission(area, verb, env))),
);

export const STAFF_ROLE_GRANT_EXCEEDS_HOLDER = 'identity.role_grant_exceeds_holder' as const;
export const STAFF_ROLE_MAPPING_UNSET = 'identity.role_mapping_unset' as const;
export const STAFF_BUSINESS_USER_NOT_STAFF = 'identity.business_user_not_staff' as const;
export const STAFF_PERMISSION_INVALID = 'identity.staff_permission_invalid' as const;
export const STAFF_SELF_GRANT = 'identity.staff_self_grant' as const;

export type StaffPermissionRefusalCode =
  | typeof STAFF_ROLE_GRANT_EXCEEDS_HOLDER
  | typeof STAFF_ROLE_MAPPING_UNSET
  | typeof STAFF_BUSINESS_USER_NOT_STAFF
  | typeof STAFF_PERMISSION_INVALID
  | typeof STAFF_SELF_GRANT;

export class StaffPermissionError extends Error {
  readonly code: StaffPermissionRefusalCode;
  readonly detail: readonly string[];
  constructor(code: StaffPermissionRefusalCode, detail: readonly string[] = []) {
    super(detail.length > 0 ? `${code}: ${detail.join(', ')}` : code);
    this.name = 'StaffPermissionError';
    this.code = code;
    this.detail = detail;
  }
}

export const STAFF_ROLE_KINDS = ['builtin', 'custom'] as const;
export type StaffRoleKind = (typeof STAFF_ROLE_KINDS)[number];

export type StaffRole = {
  readonly id: string;
  readonly name: string;
  readonly kind: StaffRoleKind;
  readonly allow: readonly StaffPermission[];
  readonly deny: readonly StaffPermission[];
};

export type StaffEffectivePermissions = {
  readonly allow: ReadonlySet<StaffPermission>;
  readonly deny: ReadonlySet<StaffPermission>;
};

function assertCataloguePermissions(role: StaffRole): void {
  const invalid = [...role.allow, ...role.deny].filter((p) => !isStaffPermission(p));
  if (invalid.length > 0) throw new StaffPermissionError(STAFF_PERMISSION_INVALID, [role.id, ...invalid.map(String)]);
}

export function resolveStaffPermissions(roles: readonly StaffRole[]): StaffEffectivePermissions {
  const allow = new Set<StaffPermission>();
  const deny = new Set<StaffPermission>();
  for (const role of roles) {
    assertCataloguePermissions(role);
    for (const p of role.allow) allow.add(p);
    for (const p of role.deny) deny.add(p);
  }
  for (const p of deny) allow.delete(p);
  return { allow, deny };
}

export function hasStaffPermission(effective: StaffEffectivePermissions, area: StaffArea, verb: StaffVerb, env: StaffEnv): boolean {
  const p = staffPermission(area, verb, env);
  return !effective.deny.has(p) && effective.allow.has(p);
}

export type StaffAreaVerb = `${StaffArea}:${StaffVerb}`;

export const STAFF_AREA_VERBS: readonly StaffAreaVerb[] = STAFF_AREAS.flatMap((area) =>
  STAFF_VERBS.map((verb) => `${area}:${verb}` as const),
);

const AREA_VERB_SET: ReadonlySet<string> = new Set(STAFF_AREA_VERBS);

export function isStaffAreaVerb(value: unknown): value is StaffAreaVerb {
  return typeof value === 'string' && AREA_VERB_SET.has(value);
}

export function staffPermissionsForEnv(effective: StaffEffectivePermissions, env: StaffEnv): StaffAreaVerb[] {
  return STAFF_AREAS.flatMap((area) =>
    STAFF_VERBS.filter((verb) => hasStaffPermission(effective, area, verb, env)).map((verb) => `${area}:${verb}` as const),
  );
}

export const BUILTIN_STAFF_ROLE_NAMES = ['founder', 'compliance', 'support', 'finance', 'developer'] as const;
export type BuiltinStaffRoleName = (typeof BUILTIN_STAFF_ROLE_NAMES)[number];

export type BuiltinStaffRoleMapping = {
  readonly allow: readonly StaffPermission[];
  readonly deny: readonly StaffPermission[];
};

export const BUILTIN_STAFF_ROLE_MAPPINGS: Readonly<Record<BuiltinStaffRoleName, BuiltinStaffRoleMapping | null>> = {
  founder: null,
  compliance: null,
  support: null,
  finance: null,
  developer: null,
};

export function builtinStaffRoleForAssignment(
  name: BuiltinStaffRoleName,
  mappings: Readonly<Record<BuiltinStaffRoleName, BuiltinStaffRoleMapping | null>> = BUILTIN_STAFF_ROLE_MAPPINGS,
): StaffRole {
  const mapping = mappings[name];
  if (mapping === null || mapping === undefined) throw new StaffPermissionError(STAFF_ROLE_MAPPING_UNSET, [name]);
  const role: StaffRole = { id: `builtin:${name}`, name, kind: 'builtin', allow: mapping.allow, deny: mapping.deny };
  assertCataloguePermissions(role);
  return role;
}
