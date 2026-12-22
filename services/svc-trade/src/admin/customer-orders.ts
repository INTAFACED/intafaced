import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import type { SupportTradeOrder } from '@intafaced/contracts/trade-call-schemas';
import { presentCcxtOrder } from '../private-rest.js';
import { toOrder, type OrderRow } from '../spot/rows.js';
import { requireOperator, writeOperatorAudit } from './common.js';

const CUSTOMER_LOOKUP_SCOPE = 'support:lookup' satisfies Scope;
const CUSTOMER_ORDERS_AUDIT_KIND = 'customer_orders.read' as const;

function customerOrdersAuditId(input: { operatorId: string; userId: string; limit: number; readAt: string }): string {
  const key = [CUSTOMER_ORDERS_AUDIT_KIND, input.operatorId, input.userId, String(input.limit), input.readAt].join('|');
  const bytes = Buffer.from(createHash('sha256').update(key).digest().subarray(0, 16));
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x50, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

interface OrderReadRow extends OrderRow {
  symbol: string;
  has_stop_trigger: boolean;
  stop_kind?: string | null;
}

async function selectCustomerOrders(sql: TransactionSql, userId: string, rows: number): Promise<OrderReadRow[]> {
  return sql<OrderReadRow[]>`
    SELECT o.*, m.symbol, (t.order_id IS NOT NULL) AS has_stop_trigger, t.kind AS stop_kind
      FROM trade.orders o
      JOIN trade.markets m ON m.id = o.market_id
      LEFT JOIN trade.order_stop_trigger t ON t.order_id = o.id
     WHERE o.user_id = ${userId}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT ${rows}`;
}

function toSupportOrder(row: OrderReadRow): SupportTradeOrder {
  const view = presentCcxtOrder(toOrder(row), row.symbol);
  return {
    orderId: view.id,
    symbol: view.symbol,
    side: view.side,
    type: row.has_stop_trigger && view.type === 'limit' ? (row.stop_kind === 'stop' ? 'stop' : 'stop_limit') : view.type,
    status: view.status,
    qty: view.amount,
    filledQty: view.filled,
    limitPrice: view.price,
    rejectCode: view.rejectCode,
    recoveryRequired: view.recoveryRequired,
    createdAt: view.datetime,
  };
}

export interface CustomerOrders {
  readonly userId: string;
  readonly readAt: string;
  readonly orders: SupportTradeOrder[];
  readonly truncated: boolean;
}

export class CustomerOrdersAdmin {
  constructor(private readonly deps: { readonly sql: Sql; readonly now: () => Date }) {}

  async read(principal: Principal, input: { userId: string; limit: number }): Promise<CustomerOrders> {
    requireOperator(principal);
    requireScope(principal, CUSTOMER_LOOKUP_SCOPE);
    const readAt = this.deps.now();
    const auditId = customerOrdersAuditId({
      operatorId: principal.userId,
      userId: input.userId,
      limit: input.limit,
      readAt: readAt.toISOString(),
    });
    return this.deps.sql.begin('isolation level repeatable read', async (tx) => {
      const rows = await selectCustomerOrders(tx, input.userId, input.limit + 1);
      const page = rows.slice(0, input.limit);
      await writeOperatorAudit(
        tx,
        {
          id: auditId,
          kind: CUSTOMER_ORDERS_AUDIT_KIND,
          operatorId: principal.userId,
          accountId: input.userId,
          objectId: input.userId,
          approverId: null,
          reason: null,
          detail: { limit: input.limit, orders: page.length, truncated: rows.length > input.limit },
        },
        readAt,
      );
      return {
        userId: input.userId,
        readAt: readAt.toISOString(),
        orders: page.map(toSupportOrder),
        truncated: rows.length > input.limit,
      };
    });
  }
}
