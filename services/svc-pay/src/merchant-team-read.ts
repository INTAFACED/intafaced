import type { Sql } from 'postgres';
import { roleHasPermission, type MerchantPermission, type TeamRole } from './merchant-ops/roles.js';

export type MerchantReadPermission = 'payments.read' | 'settlements.read' | 'halts.read' | 'profile.read';

const STORED_ROLES = new Set<TeamRole>(['admin', 'finance', 'developer', 'viewer']);

export interface MerchantTeamRead {
  allows(userId: string | undefined, merchantId: string, permission: MerchantReadPermission): Promise<boolean>;
  activeRole(userId: string | undefined, merchantId: string): Promise<TeamRole | null>;
}

export function teamReadFromSql(sql: Sql): MerchantTeamRead {
  return {
    async activeRole(userId, merchantId) {
      if (!userId) return null;
      const rows = await sql<Array<{ role: string }>>`
        SELECT role FROM pay.merchant_team_members
         WHERE merchant_id = ${merchantId} AND user_id = ${userId} AND status = 'active'
         LIMIT 1`;
      const role = rows[0]?.role;
      if (!role || !STORED_ROLES.has(role as TeamRole)) return null;
      return role as TeamRole;
    },
    async allows(userId, merchantId, permission) {
      const role = await this.activeRole(userId, merchantId);
      if (!role) return false;
      return roleHasPermission(role, permission as MerchantPermission);
    },
  };
}
