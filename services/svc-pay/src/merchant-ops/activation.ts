import type { Sql } from 'postgres';
import type { MerchantActivation } from '@intafaced/contracts/merchant-activation';
import type { MerchantStatus as Status } from '../merchant-state-service.js';
import { MerchantOpsError } from './errors.js';
import { iso } from './money.js';
import { assertPermission, type MerchantCaller } from './roles.js';

export class MerchantActivationView {
  constructor(private readonly sql: Sql) {}

  async get(caller: MerchantCaller): Promise<MerchantActivation> {
    assertPermission(caller, 'kyb.read');
    const rows = await this.sql<Array<{ status: Status; last_to: Status | null; last_at: Date | null }>>`
      SELECT m.status::text AS status, e.to_status::text AS last_to, e.created_at AS last_at
        FROM pay.merchants m
        LEFT JOIN LATERAL (
          SELECT to_status, created_at
            FROM pay.merchant_status_events
           WHERE merchant_id = m.id
           ORDER BY seq DESC
           LIMIT 1
        ) e ON true
       WHERE m.id = ${caller.merchantId}`;
    const row = rows[0];
    if (!row) throw new MerchantOpsError('pay.merchant_ops_not_merchant', 'not_found');
    return activationOf(row.status, row.last_to, row.last_at);
  }
}

function activationOf(status: Status, lastTo: Status | null, lastAt: Date | null): MerchantActivation {
  if (status !== 'active') return { activation: 'unconfirmed', status, activatedAt: null, reason: 'not_active' };
  if (lastTo === 'active' && lastAt) return { activation: 'confirmed', status: 'active', activatedAt: iso(lastAt) };
  return { activation: 'unconfirmed', status, activatedAt: null, reason: 'no_activation_record' };
}
