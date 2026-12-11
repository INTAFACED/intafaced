import type { Sql } from 'postgres';
import { ZERO, conversionInventory, parseAmount, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { ConversionInventorySource } from '../treasury/exposure.js';

export function createConversionInventory(_sql: Sql, ledger?: Pick<LedgerClient, 'balance'>): ConversionInventorySource {
  return {
    wired: true,
    async openInventory(conn: Sql, assetId: string): Promise<Amount> {
      const rows = await conn<Array<{ total: string }>>`
        SELECT COALESCE(SUM(from_amount), 0)::text AS total
          FROM pay.conversion_orders
         WHERE from_asset = ${assetId}
           AND status IN ('intent_committed', 'placing', 'placed')
      `;
      const total = rows[0]?.total;
      let open = total === undefined ? ZERO : parseAmount(total);
      if (ledger) {
        const held = await ledger.balance(conversionInventory(assetId));
        if (held.amount < 0n) open += -held.amount;
      }
      return open;
    },
  };
}
