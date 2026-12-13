import type { Principal } from '@intafaced/auth';
import type { Sql } from 'postgres';
import { roleHasPermission, type MerchantRole } from '../merchant-ops/roles.js';

export interface ControlAccessPorts {
  canViewMerchant(principal: Principal, merchantId: string): Promise<boolean>;
  canApprovePayout(principal: Principal, merchantId: string): Promise<boolean>;
}

export function ownerAccessPorts(sql: Sql): ControlAccessPorts {
  const isOwner = async (principal: Principal, merchantId: string): Promise<boolean> => {
    if (!principal?.userId) return false;
    const rows = await sql`SELECT 1 FROM pay.merchants WHERE id = ${merchantId} AND user_id = ${principal.userId}`;
    return rows.length > 0;
  };
  return { canViewMerchant: isOwner, canApprovePayout: isOwner };
}

export async function roleOnMerchantForUser(sql: Sql, userId: string, merchantId: string): Promise<MerchantRole | null> {
  if (!userId) return null;
  const owned = await sql`SELECT 1 FROM pay.merchants WHERE id = ${merchantId} AND user_id = ${userId}`;
  if (owned.length > 0) return 'owner';
  const member = await sql<Array<{ role: MerchantRole }>>`
    SELECT role FROM pay.merchant_team_members
     WHERE merchant_id = ${merchantId} AND user_id = ${userId} AND status = 'active'
  `;
  return member[0]?.role ?? null;
}

export async function roleOnMerchant(sql: Sql, principal: Principal, merchantId: string): Promise<MerchantRole | null> {
  if (!principal?.userId) return null;
  return roleOnMerchantForUser(sql, principal.userId, merchantId);
}

export function teamAccessPorts(sql: Sql): ControlAccessPorts {
  return {
    canViewMerchant: async (principal, merchantId) => {
      const role = await roleOnMerchant(sql, principal, merchantId);
      return role !== null && (roleHasPermission(role, 'payout.request') || roleHasPermission(role, 'payout.approve'));
    },
    canApprovePayout: async (principal, merchantId) => {
      const role = await roleOnMerchant(sql, principal, merchantId);
      return role !== null && roleHasPermission(role, 'payout.approve');
    },
  };
}
