import type { Principal } from '@intafaced/auth';
import type { Sql } from 'postgres';
import { MerchantOpsError } from './errors.js';
import { TEAM_ROLES } from '@intafaced/contracts/pay-merchant-ops-procedures';

export type TeamRole = (typeof TEAM_ROLES)[number];
export type MerchantRole = 'owner' | TeamRole;

export const MERCHANT_PERMISSIONS = [
  'team.read',
  'team.manage',
  'disputes.read',
  'disputes.respond',
  'invoices.read',
  'invoices.write',
  'customers.read',
  'kyb.read',
  'profile.read',
  'profile.manage',
  'exports.create',
  'exports.read',
  'notifications.read',
  'notifications.manage',
  'payments.read',
  'settlements.read',
  'halts.read',
  'payout.request',
  'payout.approve',
  'activity.read',
  'payouts.read',
  'webhooks.read',
  'webhooks.manage',
  'products.read',
  'products.manage',
  'payments.unmask',
] as const;
export type MerchantPermission = (typeof MERCHANT_PERMISSIONS)[number];

const READS: readonly MerchantPermission[] = [
  'team.read',
  'disputes.read',
  'invoices.read',
  'customers.read',
  'kyb.read',
  'profile.read',
  'exports.read',
  'notifications.read',
  'payments.read',
  'settlements.read',
  'halts.read',
  'activity.read',
  'payouts.read',
  'products.read',
];

const ROLE_PERMISSIONS: Record<MerchantRole, ReadonlySet<MerchantPermission>> = {
  owner: new Set(MERCHANT_PERMISSIONS),
  admin: new Set(MERCHANT_PERMISSIONS),
  finance: new Set<MerchantPermission>([
    ...READS,
    'disputes.respond',
    'invoices.write',
    'exports.create',
    'notifications.manage',
    'payout.request',
    'payout.approve',
    'payments.unmask',
  ]),
  developer: new Set<MerchantPermission>([...READS, 'exports.create', 'webhooks.read', 'webhooks.manage', 'products.manage']),
  viewer: new Set<MerchantPermission>(READS),
};

export function roleHasPermission(role: MerchantRole, permission: MerchantPermission): boolean {
  return ROLE_PERMISSIONS[role].has(permission);
}

const PAY_STEP_UP_ROLES = new Set<MerchantRole>(['owner', 'admin', 'finance']);

export function payStepUpPermissions(role: MerchantRole | null): { 'refunds.create': boolean; 'payout.send': boolean } {
  const allowed = role !== null && PAY_STEP_UP_ROLES.has(role);
  return { 'refunds.create': allowed, 'payout.send': allowed };
}

const FULL_PRICING = new Set<MerchantRole>(['owner', 'admin', 'finance']);

export function seesFullPricing(role: MerchantRole): boolean {
  return FULL_PRICING.has(role);
}

export function pricingVisibilityFor(role: MerchantRole): 'full' | 'fee_only' {
  return seesFullPricing(role) ? 'full' : 'fee_only';
}

export function capabilityFlags(role: MerchantRole): { [K in MerchantPermission]: boolean } {
  return Object.fromEntries(MERCHANT_PERMISSIONS.map((permission) => [permission, roleHasPermission(role, permission)])) as {
    [K in MerchantPermission]: boolean;
  };
}

const WRITE_PERMISSIONS = new Set<MerchantPermission>(MERCHANT_PERMISSIONS.filter((permission) => !READS.includes(permission)));

export function capabilityFlagsForSession(role: MerchantRole, sessionInteractive: boolean): { [K in MerchantPermission]: boolean } {
  const flags = capabilityFlags(role);
  if (sessionInteractive) return flags;
  return Object.fromEntries(
    MERCHANT_PERMISSIONS.map((permission) => [permission, flags[permission] && !WRITE_PERMISSIONS.has(permission)]),
  ) as {
    [K in MerchantPermission]: boolean;
  };
}

export function rolesWithPermission(permission: MerchantPermission): MerchantRole[] {
  return (Object.keys(ROLE_PERMISSIONS) as MerchantRole[]).filter((r) => ROLE_PERMISSIONS[r].has(permission));
}

export interface MerchantCaller {
  readonly merchantId: string;
  readonly userId: string;
  readonly sessionId?: string | undefined;
  readonly role: MerchantRole;
  readonly viaApiKey: boolean;
  readonly interactive: boolean;
}

type CallerPrincipal = Pick<Principal, 'userId' | 'kid'> & Partial<Pick<Principal, 'sid' | 'mfa' | 'sub_account'>>;

export function isInteractivePrincipal(principal: CallerPrincipal): boolean {
  return principal.kid === undefined && principal.mfa === true && principal.sub_account === undefined;
}

export function assertPermission(caller: MerchantCaller, permission: MerchantPermission): void {
  if (!roleHasPermission(caller.role, permission)) throw new MerchantOpsError('pay.team_role_forbidden', 'forbidden');
}

export async function resolveMerchantCaller(sql: Sql, principal: CallerPrincipal): Promise<MerchantCaller> {
  const viaApiKey = principal.kid !== undefined;
  const interactive = isInteractivePrincipal(principal);
  const sessionId = principal.sid;
  const owned = await sql<Array<{ id: string }>>`SELECT id FROM pay.merchants WHERE user_id = ${principal.userId} LIMIT 1`;
  if (owned[0]) return { merchantId: owned[0].id, userId: principal.userId, sessionId, role: 'owner', viaApiKey, interactive };
  const member = await sql<Array<{ merchant_id: string; role: TeamRole }>>`
    SELECT m.merchant_id, m.role
      FROM pay.merchant_team_members m
     WHERE m.user_id = ${principal.userId} AND m.status = 'active'
     LIMIT 1`;
  if (!member[0]) throw new MerchantOpsError('pay.merchant_ops_not_merchant', 'forbidden');
  return { merchantId: member[0].merchant_id, userId: principal.userId, sessionId, role: member[0].role, viaApiKey, interactive };
}

export async function requireMerchantPermission(
  sql: Sql,
  principal: CallerPrincipal,
  permission: MerchantPermission,
): Promise<MerchantCaller> {
  const caller = await resolveMerchantCaller(sql, principal);
  assertPermission(caller, permission);
  return caller;
}
export { TEAM_ROLES };
