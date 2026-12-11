import type { Sql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';

export type OrderLink =
  | { readonly role: 'entry'; readonly closePrice: string; readonly closeOrderId: string | null }
  | { readonly role: 'close'; readonly entryOrderId: string };

export async function readOrderLinks(sql: Sql, orderIds: readonly string[]): Promise<Map<string, OrderLink>> {
  const out = new Map<string, OrderLink>();
  if (orderIds.length === 0) return out;
  const rows = await sql<Array<{ order_id: string; exit_order_id: string | null; take_profit: string }>>`
    SELECT order_id, exit_order_id, take_profit::text
      FROM trade.order_bracket_intent
     WHERE kind = 'oto' AND (order_id IN ${sql(orderIds)} OR exit_order_id IN ${sql(orderIds)})
  `;
  const asked = new Set(orderIds);
  for (const row of rows) {
    if (asked.has(row.order_id)) {
      out.set(row.order_id, {
        role: 'entry',
        closePrice: formatAmount(parseAmount(row.take_profit)),
        closeOrderId: row.exit_order_id,
      });
    }
    if (row.exit_order_id !== null && asked.has(row.exit_order_id)) {
      out.set(row.exit_order_id, { role: 'close', entryOrderId: row.order_id });
    }
  }
  return out;
}
