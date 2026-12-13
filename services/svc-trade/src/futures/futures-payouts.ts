import { claimRow, type Queryable } from '@intafaced/db';
import { formatAmount, parseAmount, refusedWith, type Amount, type LedgerClient } from '@intafaced/ledger-client';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import { z } from 'zod';
import { futuresProfitCall } from './close-calls.js';
import type { Sql } from 'postgres';

export const CLEARING_POT_SHORT = 'trade.clearing_pot_short' as const;

export type PayoutState = 'pending' | 'paid';

export interface FuturesPayout {
  readonly profitId: string;
  readonly positionId: string;
  readonly assetId: string;
  readonly amount: string;
  readonly state: PayoutState;
  readonly refusalCode: string | null;
  readonly createdAt: string;
  readonly paidAt: string | null;
}

const PayoutRowSchema = z.object({
  profit_id: z.string(),
  position_id: z.string(),
  user_id: z.string(),
  asset_id: z.string(),
  amount: z.string(),
  state: z.enum(['pending', 'paid']),
  refusal_code: z.string().nullable(),
  created_at: z.date(),
  paid_at: z.date().nullable(),
});
type PayoutRow = z.infer<typeof PayoutRowSchema>;

const payoutCall = futuresProfitCall;

export type PayoutLedger = Pick<LedgerClient, 'balance'> & RecipePoster;

export async function payOrOweProfit(input: {
  tx: Queryable;
  ledger: PayoutLedger;
  profitId: string;
  positionId: string;
  userId: string;
  assetId: string;
  amount: Amount;
}): Promise<PayoutState> {
  await input.tx`
    INSERT INTO trade.futures_payouts
      (profit_id, position_id, user_id, asset_id, amount, state, refusal_code, attempts, last_attempt_at)
    VALUES (
      ${input.profitId}, ${input.positionId}, ${input.userId}, ${input.assetId}, ${formatAmount(input.amount)},
      'pending', ${CLEARING_POT_SHORT}, 1, now()
    )
    ON CONFLICT (profit_id) DO NOTHING
  `;
  return claimRow(input.tx, {
    lock: (tx) => tx`
      SELECT * FROM trade.futures_payouts
      WHERE profit_id = ${input.profitId}
      FOR UPDATE
    `,
    decide: async (rows, tx) => {
      const [row] = PayoutRowSchema.array().parse(rows);
      if (!row) throw new Error(`payout ${input.profitId} missing after insert`);
      const call = payoutCall({
        profitId: row.profit_id,
        positionId: row.position_id,
        userId: row.user_id,
        assetId: row.asset_id,
        amount: parseAmount(row.amount),
      });
      try {
        await input.ledger.postRecipe(call);
      } catch (err) {
        if (refusedWith(err, ['ledger.insufficient_funds'])) return 'pending';
        throw err;
      }
      await tx`
        UPDATE trade.futures_payouts
        SET state = 'paid', paid_at = now(), refusal_code = NULL
        WHERE profit_id = ${input.profitId} AND state = 'pending'
      `;
      return 'paid';
    },
  });
}

export interface PayoutTickResult {
  readonly paid: readonly string[];
  readonly stillPending: readonly string[];
  readonly errored: readonly { profitId: string; message: string }[];
}

async function listPendingPayoutIds(sql: Sql, limit: number): Promise<readonly string[]> {
  const rows = await sql<{ profit_id: string }[]>`
    SELECT profit_id FROM trade.futures_payouts
    WHERE state = 'pending'
    ORDER BY created_at, profit_id
    LIMIT ${limit}
  `;
  return rows.map((r) => r.profit_id);
}

async function settleOnePayout(sql: Sql, ledger: PayoutLedger, profitId: string): Promise<'paid' | 'pending' | 'skipped'> {
  return claimRow(sql, {
    lock: (tx) => tx`
      SELECT * FROM trade.futures_payouts
      WHERE profit_id = ${profitId} AND state = 'pending'
      FOR UPDATE SKIP LOCKED
    `,
    decide: async (rows, tx) => {
      const [row] = PayoutRowSchema.array().parse(rows);
      if (!row) return 'skipped';
      const amount = parseAmount(row.amount);
      let posted = false;
      try {
        await ledger.postRecipe(
          payoutCall({ profitId: row.profit_id, positionId: row.position_id, userId: row.user_id, assetId: row.asset_id, amount }),
        );
        posted = true;
      } catch (err) {
        if (!refusedWith(err, ['ledger.insufficient_funds'])) throw err;
      }
      if (posted) {
        await tx`
          UPDATE trade.futures_payouts
          SET state = 'paid', paid_at = now(), refusal_code = NULL, attempts = attempts + 1, last_attempt_at = now()
          WHERE profit_id = ${profitId}
        `;
        return 'paid';
      }
      await tx`
        UPDATE trade.futures_payouts
        SET attempts = attempts + 1, last_attempt_at = now()
        WHERE profit_id = ${profitId}
      `;
      return 'pending';
    },
  });
}

export async function runPayoutTick(input: { sql: Sql; ledger: PayoutLedger; limit?: number }): Promise<PayoutTickResult> {
  const ids = await listPendingPayoutIds(input.sql, input.limit ?? 200);
  const paid: string[] = [];
  const stillPending: string[] = [];
  const errored: { profitId: string; message: string }[] = [];
  for (const profitId of ids) {
    try {
      const outcome = await settleOnePayout(input.sql, input.ledger, profitId);
      if (outcome === 'paid') paid.push(profitId);
      else if (outcome === 'pending') stillPending.push(profitId);
    } catch (err) {
      errored.push({ profitId, message: err instanceof Error ? err.message : String(err) });
    }
  }
  return { paid, stillPending, errored };
}

function present(row: PayoutRow): FuturesPayout {
  return {
    profitId: row.profit_id,
    positionId: row.position_id,
    assetId: row.asset_id,
    amount: formatAmount(parseAmount(row.amount)),
    state: row.state,
    refusalCode: row.refusal_code,
    createdAt: row.created_at.toISOString(),
    paidAt: row.paid_at ? row.paid_at.toISOString() : null,
  };
}

export async function listPayoutsForUser(sql: Queryable, userId: string, limit = 100): Promise<readonly FuturesPayout[]> {
  const rows = await sql<PayoutRow[]>`
    SELECT * FROM trade.futures_payouts
    WHERE user_id = ${userId}
    ORDER BY created_at DESC, profit_id
    LIMIT ${limit}
  `;
  return rows.map(present);
}

export async function pendingPayoutTotals(sql: Queryable): Promise<readonly { assetId: string; owed: string; count: number }[]> {
  const rows = await sql<{ asset_id: string; owed: string; n: string }[]>`
    SELECT asset_id, sum(amount)::text AS owed, count(*)::text AS n
    FROM trade.futures_payouts
    WHERE state = 'pending'
    GROUP BY asset_id
    ORDER BY asset_id
  `;
  return rows.map((r) => ({ assetId: r.asset_id, owed: formatAmount(parseAmount(r.owed)), count: Number(r.n) }));
}
