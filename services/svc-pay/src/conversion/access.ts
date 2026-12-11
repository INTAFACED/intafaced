import type { Sql } from 'postgres';
import { merchantNotOnTeam } from './errors.js';

export interface ConversionCaller {
  readonly userId: string;
}

export async function assertOnMerchantTeam(sql: Sql, caller: ConversionCaller, merchantId: string): Promise<{ merchantUserId: string }> {
  const rows = await sql<Array<{ user_id: string }>>`
    SELECT m.user_id
      FROM pay.merchants m
     WHERE m.id = ${merchantId}
       AND (
         m.user_id = ${caller.userId}
         OR EXISTS (
           SELECT 1 FROM pay.merchant_team_members t
            WHERE t.merchant_id = m.id AND t.user_id = ${caller.userId} AND t.status = 'active'
         )
       )
  `;
  const row = rows[0];
  if (!row) throw merchantNotOnTeam();
  return { merchantUserId: row.user_id };
}
