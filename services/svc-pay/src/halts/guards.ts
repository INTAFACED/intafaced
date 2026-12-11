import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { PayGuardRefusal, type GuardReplay, type PartialPayGuards } from '../seams/guards.js';
import { merchantIdsWithLegacySettlement, type SettlementBookReader } from '../settlement-book.js';
import { findBlockingHalt, findBlockingHaltForTargets, railHaltKey, userHaltKey } from './store.js';
import type { PayHaltScope } from './types.js';

const RETRYABLE_PG = new Set(['40001', '40P01']);

export const GUARD_HALTED = 'pay.guard_halted' as const;
export const GUARD_HALT_STORE_UNAVAILABLE = 'pay.guard_halt_store_unavailable' as const;

const passes = (replay: GuardReplay): boolean => replay.kind !== 'fresh';
const passesRailSend = (replay: GuardReplay): boolean => replay.kind === 'replay';

async function assertNotHalted(
  conn: Queryable,
  scope: PayHaltScope,
  merchantId: string | undefined,
  replay: GuardReplay,
  opts: { railSend?: boolean; railId?: string } = {},
): Promise<void> {
  if (opts.railSend ? passesRailSend(replay) : passes(replay)) return;
  let blocking;
  try {
    blocking = await findBlockingHalt(conn, scope, merchantId, opts.railId);
  } catch (error) {
    if (RETRYABLE_PG.has((error as { code?: string } | null)?.code ?? '')) throw error;
    throw new PayGuardRefusal(GUARD_HALT_STORE_UNAVAILABLE, 'unavailable');
  }
  if (blocking) throw new PayGuardRefusal(GUARD_HALTED, 'unavailable');
}

async function assertUserMoneyNotHalted(
  conn: Sql,
  userId: string,
  railId: string,
  replay: GuardReplay,
  ledger: SettlementBookReader | undefined,
): Promise<void> {
  if (passesRailSend(replay)) return;
  let targets: string[];
  try {
    const legacy = await merchantIdsWithLegacySettlement(conn, ledger, userId);
    targets = [...legacy, userHaltKey(userId), railHaltKey(railId)];
  } catch (error) {
    if (RETRYABLE_PG.has((error as { code?: string } | null)?.code ?? '')) throw error;
    throw new PayGuardRefusal(GUARD_HALT_STORE_UNAVAILABLE, 'unavailable');
  }
  let blocking;
  try {
    blocking = await findBlockingHaltForTargets(conn, 'payout', targets);
  } catch (error) {
    if (RETRYABLE_PG.has((error as { code?: string } | null)?.code ?? '')) throw error;
    throw new PayGuardRefusal(GUARD_HALT_STORE_UNAVAILABLE, 'unavailable');
  }
  if (blocking) throw new PayGuardRefusal(GUARD_HALTED, 'unavailable');
}

export function createHaltGuards(deps: {
  sql: Sql;
  ledger?: SettlementBookReader;
}): PartialPayGuards {
  return {
    beforePaymentAdmit: (ctx) => assertNotHalted(ctx.tx, 'intake', ctx.merchantId, ctx.replay),
    beforePayoutAdmit: (ctx) => assertNotHalted(ctx.tx, 'payout', ctx.merchantId, ctx.replay, { railSend: true, railId: ctx.railId }),
    beforePayoutExecute: (ctx) => assertNotHalted(ctx.sql, 'payout', ctx.merchantId, ctx.replay, { railSend: true, railId: ctx.railId }),
    beforeSettlementRun: (ctx) => assertNotHalted(ctx.sql, 'settlement', ctx.merchantId, ctx.replay),
    beforeConversion: (ctx) => assertNotHalted(ctx.tx, 'conversion', ctx.merchantId, ctx.replay),
    beforeUserMoneyWithdrawal: (ctx) => assertUserMoneyNotHalted(ctx.tx, ctx.userId, ctx.rail, ctx.replay, deps.ledger),
  };
}
