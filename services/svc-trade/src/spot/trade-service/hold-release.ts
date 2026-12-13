import type { Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import type { PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { z } from 'zod';
import { isBuybackUser, isHouseMmUser } from '../buyback-order.js';
import { assertFillsPaid } from './fill-booking.js';
import { fillsProveNoFill } from './internal.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { TradeError, type OrderRecord } from '../types.js';

export type CancelEvidence =
  | { readonly engineLeftQty: Amount }
  | { readonly engineMissSighted: { readonly floorSeconds: number } }
  | { readonly noEngineFill: 'never_on_engine' | 'paper_market' | 'no_hold' | 'oco_legs_settled' };

const QtyRow = z.object({ qty: z.string() });
const MissRow = z.object({
  count: z.string(),
  qty: z.string(),
  first_seen_at: z.date().nullable(),
  due: z.boolean().nullable(),
  stale: z.boolean().nullable(),
});

async function assertEngineFillsWritten(tx: Queryable, order: OrderRecord, engineLeftQty: Amount): Promise<void> {
  const engineFilled = sub(order.qty, engineLeftQty);
  if (engineFilled <= 0n) return;
  const [written] = QtyRow.array().parse(await tx`SELECT COALESCE(SUM(qty), 0)::text AS qty FROM trade.fills WHERE order_id = ${order.id}`);
  const recorded = parseAmount(written?.qty ?? '0');
  if (recorded >= engineFilled) return;
  throw new TradeError(
    `order ${order.id}: the engine filled ${formatAmount(engineFilled)} but ${formatAmount(recorded)} is settled; the cancel waits for the fill`,
    'trade.cancel_ahead_of_fill',
    { engineFilled: formatAmount(engineFilled), settled: formatAmount(recorded) },
  );
}

async function assertMissProven(tx: Queryable, order: OrderRecord, floor: number): Promise<void> {
  const unproven = (why: string) => new TradeError(`order ${order.id}: ${why}`, 'trade.engine_miss_unproven');
  if (!Number.isInteger(floor) || floor <= 0) {
    throw unproven("an engine miss is released only after the owner's floor, and none is set");
  }
  const [proof] = MissRow.array().parse(
    await tx`
      SELECT (SELECT COUNT(*)::text FROM trade.fills WHERE order_id = ${order.id}) AS count,
             (SELECT COALESCE(SUM(qty), 0)::text FROM trade.fills WHERE order_id = ${order.id}) AS qty,
             s.first_seen_at,
             (s.first_seen_at <= now() - make_interval(secs => ${floor})) AS due,
             (s.first_seen_at < o.updated_at) AS stale
        FROM trade.orders o
        LEFT JOIN trade.operator_sweep_sightings s ON s.order_id = o.id
       WHERE o.id = ${order.id}
         FOR UPDATE OF o
    `,
  );
  const fills = { count: Number(proof?.count ?? '0'), qty: parseAmount(proof?.qty ?? '0') };
  if (!fillsProveNoFill(order.filledQty, fills)) {
    throw unproven(`the engine no longer lists it but trade.fills show ${formatAmount(fills.qty)}; the hold stays`);
  }
  if (proof?.stale === true) {
    throw unproven(
      `its engine miss was seen at ${proof.first_seen_at?.toISOString()}, before the order last changed; the engine may have listed it since`,
    );
  }
  if (proof?.due !== true) {
    throw unproven(
      proof?.first_seen_at
        ? `its engine miss was first seen at ${proof.first_seen_at.toISOString()}, less than ${floor}s ago; a full fill may still be settling`
        : 'its engine miss has not been sighted before; a full fill may still be settling',
    );
  }
}

export class OrderSettled {
  readonly #order: OrderRecord;

  private constructor(order: OrderRecord) {
    this.#order = order;
  }

  static async prove(
    svc: Pick<TradeServiceInternal, 'ledger'>,
    tx: Queryable,
    { order, evidence }: { readonly order: OrderRecord; readonly evidence: CancelEvidence | undefined },
  ): Promise<OrderSettled> {
    if (evidence && 'engineLeftQty' in evidence) await assertEngineFillsWritten(tx, order, evidence.engineLeftQty);
    if (evidence && 'engineMissSighted' in evidence) await assertMissProven(tx, order, evidence.engineMissSighted.floorSeconds);
    await assertFillsPaid(svc, tx, order.id);
    return new OrderSettled(order);
  }

  releaseCall(amount: Amount): PostRecipeCall {
    const { id: orderId, userId, holdAsset } = this.#order;
    const what = { orderId, amount: formatAmount(amount), sequence: 0 };
    if (isBuybackUser(userId)) return { recipe: 'buybackOrderHoldRelease', input: { ...what, quoteAsset: holdAsset } };
    if (isHouseMmUser(userId)) return { recipe: 'marketMakerOrderHoldRelease', input: { ...what, assetId: holdAsset } };
    return { recipe: 'orderHoldRelease', input: { ...what, userId, assetId: holdAsset } };
  }
}

export function amendReleaseCall(
  order: OrderRecord,
  hold: { readonly left: Amount; readonly required: Amount; readonly version: number },
): { readonly amount: Amount; readonly call: PostRecipeCall } {
  if (hold.left < hold.required) {
    throw new TradeError(
      `order ${order.id} remaining hold ${formatAmount(hold.left)} cannot cover amended hold ${formatAmount(hold.required)}`,
      'trade.hold_uncovered',
    );
  }
  const amount = sub(hold.left, hold.required);
  return {
    amount,
    call: {
      recipe: 'orderHoldRelease',
      input: { orderId: order.id, userId: order.userId, assetId: order.holdAsset, amount: formatAmount(amount), sequence: hold.version },
    },
  };
}

export function offEngineReleaseCall(hold: {
  readonly orderId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly amount: string;
}): PostRecipeCall {
  return { recipe: 'orderHoldRelease', input: { ...hold, sequence: 0 } };
}

export function offEngineHouseReleaseCall(hold: {
  readonly orderId: string;
  readonly assetId: string;
  readonly amount: string;
}): PostRecipeCall {
  return { recipe: 'marketMakerOrderHoldRelease', input: { ...hold, sequence: 0 } };
}
