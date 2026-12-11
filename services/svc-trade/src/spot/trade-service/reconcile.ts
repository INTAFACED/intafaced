import { formatAmount, parseAmount, POST_IN_FLIGHT_BOUND_SECONDS } from '@intafaced/ledger-client';
import { holdAccountOf } from '../buyback-order.js';
import { withMoneySpan } from '../../tracing.js';
import { ocoLegParent, settlementOrderId } from '../oco-legs.js';
import { TradeError, type ReconcileResult } from '../types.js';
import type { TradeServiceInternal } from '../trade-service.js';
import { fillsProveNoFill } from './internal.js';
import { isCloseWait } from './fill-booking.js';
import { dbNowText } from './holds.js';

export interface ReconcileOptions {
  readonly leaveLive?: boolean;
  readonly engineMissFloorSeconds?: number | null;
  readonly sightedBy?: string;
}

async function releaseEngineMiss(
  svc: TradeServiceInternal,
  orderId: string,
  opts: ReconcileOptions,
  lookedAt: Date | null,
): Promise<string | null> {
  const floor = opts.engineMissFloorSeconds ?? null;
  if (floor === null || lookedAt === null) {
    return 'trade.engine_miss_unproven: TRADE_OPERATOR_SWEEP_MIN_AGE_SECONDS is not set, and an engine miss is released only after a sighting that old; hold retained';
  }
  await svc.sql`
    INSERT INTO trade.operator_sweep_sightings (order_id, first_seen_at, sweep_request_id)
    VALUES (${orderId}, ${lookedAt}, ${opts.sightedBy ?? 'reconcile'})
    ON CONFLICT (order_id) DO UPDATE
      SET first_seen_at = EXCLUDED.first_seen_at, sweep_request_id = EXCLUDED.sweep_request_id
      WHERE trade.operator_sweep_sightings.first_seen_at
            < (SELECT o.updated_at FROM trade.orders o WHERE o.id = EXCLUDED.order_id)
  `;
  try {
    await svc.finalize(orderId, 'cancelled', undefined, { engineMissSighted: { floorSeconds: floor } });
  } catch (err) {
    if (!(err instanceof TradeError && err.code === 'trade.engine_miss_unproven')) throw err;
    return `trade.engine_miss_unproven: ${err.message}; hold retained, reconcile again after the floor`;
  }
  await svc.sql`DELETE FROM trade.operator_sweep_sightings WHERE order_id = ${orderId}`;
  return null;
}

export async function reconcileOrder(svc: TradeServiceInternal, orderId: string, opts: ReconcileOptions = {}): Promise<ReconcileResult> {
  return withMoneySpan('trade.reconcileOrder', { operation: 'reconcile_order', orderId }, async () => {
    const order = await svc.findOrder(orderId);
    if (!order) {
      return {
        orderId,
        case: 'not_found',
        action: 'none',
        holdBefore: '0',
        engineLive: null,
        detail: 'no order row',
      };
    }

    if (order.status !== 'pending' && order.status !== 'open' && order.status !== 'recovery_required') {
      return {
        orderId,
        case: 'terminal',
        action: 'none',
        holdBefore: '0',
        engineLive: null,
        detail: `status=${order.status}`,
      };
    }

    const readStartedAt = order.status === 'pending' ? await dbNowText(svc.sql) : null;
    const holdBal = (await svc.ledger.balance(holdAccountOf(order))).amount;
    const holdBefore = formatAmount(holdBal);

    if (order.status === 'pending' && holdBal === 0n) {
      const removed = readStartedAt
        ? await svc.sql<{ id: string }[]>`
            DELETE FROM trade.orders
             WHERE id = ${orderId}
               AND status = 'pending'
               AND updated_at <= ${readStartedAt}::timestamptz - make_interval(secs => ${POST_IN_FLIGHT_BOUND_SECONDS})
            RETURNING id
          `
        : [];
      if (removed.length === 0) {
        const current = await svc.findOrder(orderId);
        if (!current) {
          return {
            orderId,
            case: 'not_found',
            action: 'none',
            holdBefore,
            engineLive: null,
            detail: 'pending row vanished before the age-bounded delete',
          };
        }
        return {
          orderId,
          case: 'pending_in_flight',
          action: 'none',
          holdBefore,
          engineLive: null,
          detail:
            current.status === 'pending'
              ? 'pending row is inside the hold in-flight bound — left in place'
              : `status=${current.status} changed before the pending delete — left in place`,
        };
      }
      return {
        orderId,
        case: 'orphan_pending',
        action: 'deleted',
        holdBefore,
        engineLive: false,
        detail: 'pending row with no hold — deleted (fail-closed safe)',
      };
    }

    const lookedAt = opts.engineMissFloorSeconds == null ? null : ((await svc.sql<Array<{ at: Date }>>`SELECT now() AS at`)[0]?.at ?? null);
    const listed = await svc.matching.listOrders(order.marketId, orderId);
    const engineLive = listed.orders.some((o) => settlementOrderId(o.orderId) === orderId);
    if (engineLive) await svc.sql`DELETE FROM trade.operator_sweep_sightings WHERE order_id = ${orderId}`;
    if (opts.leaveLive && engineLive) {
      return {
        orderId,
        case: 'open_engine_live_left',
        action: 'none',
        holdBefore,
        engineLive: true,
        detail: 'live on the book; a sweep leaves a live order and its hold as they are',
      };
    }

    if (order.status === 'recovery_required') {
      if (holdBal === 0n) {
        if (engineLive && !(await svc.matching.cancel(order.marketId, orderId)).cancelled) {
          return {
            orderId,
            case: 'recovery_required_no_hold',
            action: 'fail_closed',
            holdBefore,
            engineLive: true,
            detail:
              'recovery-required order is live with no hold, but its cancel took nothing off the book; row left unfinalized, NO hold invented',
          };
        }
        await svc.finalize(orderId, 'cancelled', undefined, { noEngineFill: 'no_hold' });
        return {
          orderId,
          case: 'recovery_required_no_hold',
          action: 'fail_closed',
          holdBefore,
          engineLive,
          detail: engineLive
            ? 'recovery-required order is live but has no hold — cancelled free book risk; NO hold invented'
            : 'recovery-required order has no hold and is absent — terminalized; NO hold invented',
        };
      }
      if (engineLive) {
        return {
          orderId,
          case: 'recovery_required_live',
          action: 'none',
          holdBefore,
          engineLive: true,
          detail: `recovery-required (${order.recoveryReason ?? 'unknown'}) is live; hold retained pending engine outcome`,
        };
      }
      const recoveryFills = await svc.fillEvidence(orderId);
      if (!fillsProveNoFill(order.filledQty, recoveryFills)) {
        return {
          orderId,
          case: 'open_hold_no_engine_unknown',
          action: 'fail_closed',
          holdBefore,
          engineLive: false,
          detail: `trade.reconcile_unknown_engine_miss: recovery-required (${order.recoveryReason ?? 'unknown'}) absent from engine; trade.fills count=${recoveryFills.count} qty=${formatAmount(recoveryFills.qty)} filled_qty=${formatAmount(order.filledQty)} — hold retained`,
        };
      }
      const keptRecovery = await releaseEngineMiss(svc, orderId, opts, lookedAt);
      if (keptRecovery !== null) {
        return {
          orderId,
          case: 'open_hold_no_engine_unknown',
          action: 'fail_closed',
          holdBefore,
          engineLive: false,
          detail: `recovery-required (${order.recoveryReason ?? 'unknown'}) absent from engine; ${keptRecovery}`,
        };
      }
      return {
        orderId,
        case: 'recovery_required_absent',
        action: 'released',
        holdBefore,
        engineLive: false,
        detail: `recovery-required (${order.recoveryReason ?? 'unknown'}) absent from engine; trade.fills prove empty; remainder released once`,
      };
    }

    if (holdBal === 0n) {
      if (engineLive && !(await svc.matching.cancel(order.marketId, orderId)).cancelled) {
        return {
          orderId,
          case: 'open_engine_no_hold',
          action: 'fail_closed',
          holdBefore,
          engineLive: true,
          detail:
            'open/pending with zero hold while engine list had the order, but its cancel took nothing off the book; row left unfinalized, NO hold invented',
        };
      }
      await svc.finalize(orderId, 'cancelled', undefined, { noEngineFill: 'no_hold' });
      return {
        orderId,
        case: 'open_engine_no_hold',
        action: 'fail_closed',
        holdBefore,
        engineLive,
        detail: engineLive
          ? 'open/pending with zero hold while engine list had the order — cancelled free book risk; NO hold invented'
          : 'open/pending with zero hold and engine list miss — terminalized; NO hold invented',
      };
    }

    if (engineLive) {
      const legs = listed.orders.map((o) => o.orderId).filter((id) => ocoLegParent(id) === orderId);
      if (legs.length > 0) {
        for (const leg of legs) {
          const pulled = await svc.matching.cancel(order.marketId, leg);
          if (!pulled.cancelled) {
            return {
              orderId,
              case: 'open_hold_no_engine_unknown',
              action: 'fail_closed',
              holdBefore,
              engineLive: true,
              detail: `OCO leg ${leg} changed while reconciling; hold retained, no refund`,
            };
          }
          if (pulled.cancellation) await svc.recordOcoLegEnd(leg, pulled.cancellation.remainingQty, pulled.cancellation.reason);
        }
        if (!(await svc.ocoExecutionSettled(orderId, { requireBothLegs: false }))) {
          return {
            orderId,
            case: 'open_hold_no_engine_unknown',
            action: 'fail_closed',
            holdBefore,
            engineLive: true,
            detail: 'OCO legs executed more than has settled; hold retained until the late fill settles',
          };
        }
        await svc.finalize(orderId, 'cancelled', undefined, { noEngineFill: 'oco_legs_settled' });
      } else {
        const pulled = await svc.matching.cancel(order.marketId, orderId);
        if (!pulled.cancelled || !pulled.cancellation) {
          return {
            orderId,
            case: 'open_hold_no_engine_unknown',
            action: 'fail_closed',
            holdBefore,
            engineLive: true,
            detail: 'engine list showed the order live but its cancel took nothing off the book; hold retained, no refund',
          };
        }
        await svc.sql`
          UPDATE trade.orders SET engine_left_qty = ${pulled.cancellation.remainingQty}::numeric
           WHERE id = ${orderId} AND engine_left_qty IS NULL
        `;
        try {
          await svc.finalize(orderId, 'cancelled', undefined, { engineLeftQty: parseAmount(pulled.cancellation.remainingQty) });
        } catch (err) {
          if (!isCloseWait(err)) throw err;
          return {
            orderId,
            case: 'open_hold_no_engine_unknown',
            action: 'fail_closed',
            holdBefore,
            engineLive: true,
            detail: `${err.message}; hold retained until the fill settles and the engine's cancel event closes it`,
          };
        }
      }
      return {
        orderId,
        case: 'open_hold_engine_cleared',
        action: 'released',
        holdBefore,
        engineLive: true,
        detail: 'open+hold; engine list live then cancelled; remainder released once',
      };
    }

    const fills = await svc.fillEvidence(orderId);
    if (!fillsProveNoFill(order.filledQty, fills)) {
      return {
        orderId,
        case: 'open_hold_no_engine_unknown',
        action: 'fail_closed',
        holdBefore,
        engineLive: false,
        detail: `trade.reconcile_unknown_engine_miss: open+hold; engine list miss; trade.fills count=${fills.count} qty=${formatAmount(fills.qty)} filled_qty=${formatAmount(order.filledQty)} — hold retained, no refund`,
      };
    }

    const kept = await releaseEngineMiss(svc, orderId, opts, lookedAt);
    if (kept !== null) {
      return {
        orderId,
        case: 'open_hold_no_engine_unknown',
        action: 'fail_closed',
        holdBefore,
        engineLive: false,
        detail: `open+hold; engine list miss; ${kept}`,
      };
    }
    return {
      orderId,
      case: 'open_hold_no_engine',
      action: 'released',
      holdBefore,
      engineLive: false,
      detail: 'open+hold; engine list miss sighted the floor ago with no listing since; trade.fills prove empty; remainder released once',
    };
  });
}
