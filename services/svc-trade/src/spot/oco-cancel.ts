import type { Sql } from 'postgres';
import { requireScope, type Principal } from '@intafaced/auth';
import { TradeError, type OrderRecord } from './types.js';
import { TradeService } from './trade-service.js';
import type { MatchingClient } from './matching-client.js';
import type { CancelEvidence } from './trade-service/hold-release.js';

const OCO_SIBLING_TERMINAL = 'oco_sibling_terminal' as const;

const PULL_REASON = 'user_pull';

export function ocoSiblingIds(parentId: string): readonly [string, string] {
  return [`${parentId}:tp`, `${parentId}:sl`];
}

export function ocoSiblingsLive(orders: readonly { readonly orderId: string }[], parentId: string): boolean {
  const [tp, sl] = ocoSiblingIds(parentId);
  return orders.some((row) => row.orderId === tp || row.orderId === sl);
}

export function matchingOcoCancelRefuse(
  rejected: { readonly code: string; readonly message?: string } | null | undefined,
): TradeError | null {
  if (rejected?.code !== OCO_SIBLING_TERMINAL) return null;
  return new TradeError('an OCO sibling is already terminal; trade does not invent a trigger', 'trade.oco_sibling_terminal');
}

export function withOcoCancel(Base: typeof TradeService): typeof TradeService {
  return class OcoCancel extends Base {
    override async cancelOrder(principal: Principal, orderId: string): ReturnType<TradeService['cancelOrder']> {
      const host = this as unknown as {
        matching: MatchingClient;
        findOrder: (id: string) => Promise<OrderRecord | null>;
        finalize: (orderId: string, status: 'cancelled', reason: undefined, evidence: CancelEvidence) => Promise<void>;
        sql: Sql;
        recordOcoLegEnd: (legId: string, remainingQty: string, reason?: string | null) => Promise<void>;
        ocoExecutionSettled: (parentId: string, opts?: { requireBothLegs?: boolean }) => Promise<boolean>;
      };

      const peek = await host.findOrder(orderId);
      if (
        peek &&
        peek.userId === principal.userId &&
        (peek.status === 'open' || peek.status === 'pending' || peek.status === 'recovery_required')
      ) {
        let listed: Awaited<ReturnType<MatchingClient['listOrders']>>;
        try {
          listed = await host.matching.listOrders(peek.marketId);
        } catch {
          return super.cancelOrder(principal, orderId);
        }
        // An OCO with no leg resting but a recorded leg end is still this flow's (a crash after the pulls): it must not
        // fall through to the ordinary cancel, which would release over a fill that left the book unsettled.
        const hasLegEnd =
          ocoSiblingsLive(listed.orders, orderId) ||
          (await host.sql`SELECT 1 FROM trade.oco_leg_end WHERE parent_id = ${orderId} LIMIT 1`).length > 0;
        if (hasLegEnd) {
          requireScope(principal, 'trade:write');
          const legs = ocoSiblingIds(orderId).filter((id) => listed.orders.some((row) => row.orderId === id));
          if (legs.length < 2 && peek.filledQty <= 0n) {
            const missing = ocoSiblingIds(orderId)
              .filter((id) => !legs.includes(id))
              .map((id) => id.slice(-2));
            const pulledRows = await host.sql<Array<{ leg: string }>>`
            SELECT leg FROM trade.oco_leg_end WHERE parent_id = ${orderId} AND reason = ${PULL_REASON}
          `;
            if (!missing.every((leg) => pulledRows.some((row) => row.leg === leg))) {
              throw new TradeError('an OCO sibling is already terminal; trade does not invent a trigger', 'trade.oco_sibling_terminal');
            }
          }
          for (const leg of legs) {
            const pulled = await host.matching.cancel(peek.marketId, leg);
            if (!pulled.cancelled) {
              throw new TradeError('an OCO leg changed while cancelling; retry', 'trade.matching_unavailable');
            }
            await host.recordOcoLegEnd(leg, pulled.cancellation?.remainingQty ?? '0', PULL_REASON);
          }
          if (!(await host.ocoExecutionSettled(orderId, { requireBothLegs: legs.length === 0 }))) {
            throw new TradeError('an OCO leg filled while cancelling; retry', 'trade.matching_unavailable');
          }
          await host.finalize(orderId, 'cancelled', undefined, { noEngineFill: 'oco_legs_settled' });
          const settled = await host.findOrder(orderId);
          if (!settled) throw new TradeError(`order ${orderId} vanished during OCO cancel`, 'trade.order_not_found');
          return settled;
        }
      }

      return super.cancelOrder(principal, orderId);
    }
  };
}
