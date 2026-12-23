import type { Sql } from 'postgres';
import type { Principal } from '@intafaced/auth';
import { TRPCError } from '@intafaced/contracts/trpc';
import { grantedOwnerPayScopes, type OwnerPayScopeMerchant } from './merchant-pay-grant-path.js';

export type OwnedMerchantLookup = (userId: string) => Promise<OwnerPayScopeMerchant | null>;

export function ownedMerchantFromSql(sql: Sql): OwnedMerchantLookup {
  return async (userId) => {
    const rows = await sql<
      Array<{
        id: string;
        user_id: string;
        parent_merchant_id: string | null;
        kyb_status: OwnerPayScopeMerchant['kybStatus'];
        status: OwnerPayScopeMerchant['status'];
      }>
    >`
      SELECT id, user_id, parent_merchant_id, kyb_status, status
        FROM pay.merchants WHERE user_id = ${userId} LIMIT 1`;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      kybStatus: row.kyb_status,
      status: row.status,
      parentMerchantId: row.parent_merchant_id,
    };
  };
}

export type TeamMerchantStatusLookup = (userId: string) => Promise<ReadonlyArray<OwnerPayScopeMerchant['status']>>;

const SHUT: ReadonlySet<OwnerPayScopeMerchant['status']> = new Set(['suspended', 'closed']);

export function teamMerchantStatusesFromSql(sql: Sql): TeamMerchantStatusLookup {
  return async (userId) => {
    const rows = await sql<Array<{ status: OwnerPayScopeMerchant['status'] }>>`
      SELECT m.status::text AS status
        FROM pay.merchant_team_members t
        JOIN pay.merchants m ON m.id = t.merchant_id
       WHERE t.user_id = ${userId} AND t.status = 'active'`;
    return rows.map((row) => row.status);
  };
}

export async function assertOwnerPayScopeStillGranted(
  principal: Principal,
  scope: 'pay:read' | 'pay:write' | 'pay:onboard',
  lookup: OwnedMerchantLookup,
  teamStatuses?: TeamMerchantStatusLookup,
): Promise<void> {
  const merchant = await lookup(principal.userId);
  if (!merchant || merchant.userId !== principal.userId) {
    if (scope === 'pay:onboard' && teamStatuses && (await teamStatuses(principal.userId)).some((status) => SHUT.has(status))) {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' });
    }
    return;
  }
  if (scope === 'pay:onboard') {
    if (SHUT.has(merchant.status)) {
      throw new TRPCError({ code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' });
    }
    return;
  }
  const granted = grantedOwnerPayScopes(merchant, principal.userId);
  if (!granted.scopes.includes(scope)) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'pay.owner_grant_withdrawn' });
  }
}
