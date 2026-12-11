import type { Queryable } from '@intafaced/db';
import type { Sql } from 'postgres';
import { compare, parseAmount, type Amount } from '@intafaced/ledger-client';
import { PayGuardRefusal, type PartialPayGuards } from '../seams/guards.js';
import type { TreasuryLimits, TreasuryMode } from './config.js';
import { assetExposure, type ConversionInventorySource } from './exposure.js';
import { INTERNAL_RAIL } from '../withdrawals/internal.js';

const GUARD_TREASURY_LIMIT_UNSET = 'pay.guard_treasury_limit_unset' as const;
const GUARD_TREASURY_EXCEEDED = 'pay.guard_treasury_exposure_exceeded' as const;
const GUARD_TREASURY_INVENTORY_UNWIRED = 'pay.guard_treasury_inventory_unwired' as const;

export function createTreasuryGuards(deps: {
  mode: TreasuryMode;
  limits: TreasuryLimits;
  inventory: ConversionInventorySource;
}): PartialPayGuards {
  async function admit(conn: Queryable, assetId: string, candidate: Amount, alreadyCounted: Amount = 0n): Promise<void> {
    const limit = deps.limits.byAsset.get(assetId);
    if (limit === undefined) throw new PayGuardRefusal(GUARD_TREASURY_LIMIT_UNSET, 'refused');
    await conn`SELECT pg_advisory_xact_lock(hashtext(${`pay.treasury:${assetId}`}))`;
    const current = await assetExposure(conn, assetId, deps.limits, deps.inventory);
    const total = (current.openConversionInventory ?? 0n) + current.pendingPayouts - alreadyCounted + candidate;
    if (compare(total, limit) > 0) throw new PayGuardRefusal(GUARD_TREASURY_EXCEEDED, 'refused');
  }

  async function admitWithdrawal(conn: Sql, ctx: { userId: string; clientRef: string; assetId: string; amount: Amount }): Promise<void> {
    if (deps.limits.byAsset.get(ctx.assetId) === undefined) throw new PayGuardRefusal(GUARD_TREASURY_LIMIT_UNSET, 'refused');
    await conn`SELECT pg_advisory_xact_lock(hashtext(${`pay.treasury:${ctx.assetId}`}))`;
    const own = await conn<Array<{ amount: string }>>`
      SELECT amount::text AS amount FROM pay.withdrawals
       WHERE user_id = ${ctx.userId} AND client_ref = ${ctx.clientRef} AND asset_id = ${ctx.assetId} AND status IN ('pending', 'held')
    `;
    await admit(conn, ctx.assetId, ctx.amount, own[0] ? parseAmount(own[0].amount) : 0n);
  }

  if (deps.mode === 'off') return {};

  return {
    beforePayoutAdmit: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      await admit(ctx.tx, ctx.assetId, ctx.amount);
    },
    beforeConversion: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      if (!deps.inventory.wired) throw new PayGuardRefusal(GUARD_TREASURY_INVENTORY_UNWIRED, 'unavailable');
      await admit(ctx.tx, ctx.fromAsset, ctx.fromAmount);
    },
    beforeUserMoneyWithdrawal: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      if (ctx.rail === INTERNAL_RAIL) return;
      await admitWithdrawal(ctx.tx, ctx);
    },
  };
}
