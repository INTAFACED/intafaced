import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import { requireScope, type Principal, type Scope } from '@intafaced/auth';
import type { SupportTradeOrder } from '@intafaced/contracts';
import { selectCustomerOrders, toSupportOrder } from '../support/trade-summary.js';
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
