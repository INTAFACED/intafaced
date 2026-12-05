/**
 * Funding settlement planner (trade.futures residual).
 *
 * PURE: given open positions + an externally supplied funding rate, names
 * `futuresFundingPay` and its inputs for the ledger's `postRecipe` door, which
 * builds the post. Does NOT invent rates, does NOT post, does NOT touch
 * mark/oracle. A cron/job supplies the rate and posts the calls.
 *
 * Convention: positive rate → longs pay shorts (amount = |rate| * notional).
 * Rate is a decimal string in ABSOLUTE terms for the period (e.g. "0.0001" = 1bp).
 *
 * ── The ledger key is `(period, payer, payee)`, and it must stay that way ────
 *
 * `runFundingTick` posts these legs BEFORE it writes the settle marker, so a
 * crash in that gap replays the whole plan. The replay is only safe because the
 * ledger dedupes on the recipe key — which means the key has to identify the
 * WORK, not where the work happened to land in a loop.
 *
 * This previously appended `:${seq}`, a counter running across the nested
 * payer×payee loop. Nothing needed it — each (payer, payee) pair is emitted at
 * most once per plan, so the three ids were already unique — and it broke the
 * only property that mattered: a replay whose book has changed (one short
 * closed their position in between, which needs no job enabled and is a plain
 * `DELETE /api/v1/positions/:id`) renumbers every downstream leg. The surviving
 * pairs then arrive at the ledger under keys it has never seen, and post a
 * SECOND time. Meanwhile `applyFundingNets` is idempotent on (position, period)
 * and correctly does nothing, so `margin_current` records one charge while the
 * ledger has taken two — the inverse of #1034, reached through the gap #1047
 * left open. That is the third funding double-charge in this file's history;
 * the first two are #1034 and #1047.
 *
 * Membership + size/notional for a period is NOT decided here — the planner
 * plans whatever positions it is handed. `runFundingTick` freezes full
 * position snapshots on the first plan for a periodId
 * (`FundingPeriodStore.freezeMembership`) and passes only those frozen rows
 * into this planner. That closes both residuals: a position OPENED mid-gap
 * minting a new (payer, payee) key (C14), and a size change mid-gap re-planning
 * different amounts under the same keys (W8 notional freeze). Product law about
 * "who should have paid at the boundary" is still open; freeze-at-first-plan is
 * the money-safe rule that needs no owner number.
 *
 * The RATE is frozen the same way (`FundingPeriodStore.freezeRate`): amounts
 * depend on it, so a replay after the oracle republished the period at a new
 * rate would re-post leg 1 under the same key with a different amount.
 */
import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { assertFundingRateWithinBound } from './funding-rate-bound.js';

export interface FundingOpenPosition {
  positionId: string;
  userId: string;
  side: 'long' | 'short';
  /** Absolute contracts (size). */
  size: Amount;
  entryPrice: Amount;
  marginAsset: string;
  /**
   * Available collateral pot (`margin_current`) when known.
   * When present, a payer's planned legs never sum to more than this amount,
   * so funding never plans a leg the ledger must refuse for insufficient funds.
   */
  margin?: Amount;
}

export interface FundingPlanInput {
  /** Unique period key, e.g. marketId + ISO period start. */
  periodId: string;
  marketId: string;
  /**
   * Period funding rate as decimal string (absolute, not bps).
   * Positive: longs pay shorts. Negative: shorts pay longs.
   */
  rate: string;
  /**
   * Absolute max |rate| for this period (TRADE_FUTURES_FUNDING_MAX_ABS_RATE).
   * NO product default — null/empty refuses (unpublished bound = no charge).
   * Owner residual D2 sets the number; this field is the mechanism only.
   */
  maxAbsRate: string | null;
  positions: readonly FundingOpenPosition[];
}

export interface FundingLeg {
  /** `futuresFundingPay` on the ledger's `postRecipe` door: the ledger builds the post. */
  call: PostRecipeCall;
  /** The ledger key the door books it under, `futures.funding:<fundingId>`. */
  key: string;
  payerPositionId: string;
  payeePositionId: string;
  amount: Amount;
}

export interface FundingPlanShortfall {
  payerPositionId: string;
  payeePositionId: string;
  amount: Amount;
  reason: 'margin_capped';
}

const SCALE = 10n ** 18n;

/** Notional in quote scaled units: size * entry / SCALE. */
export function notionalQuote(size: Amount, entryPrice: Amount): Amount {
  return mul(size, entryPrice, 'floor');
}

/**
 * Payment for one side pair in a period.
 * amount = |rate| * notional (both scaled amounts).
 */
export function fundingAmount(notional: Amount, rateAbs: Amount): Amount {
  if (notional <= 0n || rateAbs <= 0n) return 0n;
  return mul(notional, rateAbs, 'floor');
}

/** The widest position id svc-trade mints (a UUID), which every funding leg must fit beside its period id. */
const WIDEST_POSITION_ID = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

/**
 * Why the ledger's funding door would refuse every leg of `periodId`, or null when it books them. It asks the door
 * itself, so the publisher never accepts a period the tick would freeze and then fail to post, leaving the payer
 * holding the payment and the payee with nothing.
 */
export function fundingPeriodIdRefusal(periodId: string): string | null {
  try {
    postRecipeRequest({
      recipe: 'futuresFundingPay',
      input: {
        fundingId: `${periodId}:${WIDEST_POSITION_ID}:${WIDEST_POSITION_ID}`,
        payerUserId: WIDEST_POSITION_ID,
        payerPositionId: WIDEST_POSITION_ID,
        payeeUserId: WIDEST_POSITION_ID,
        payeePositionId: WIDEST_POSITION_ID,
        assetId: 'USDT',
        amount: '1',
      },
    });
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

/**
 * Build funding pay recipes: each long pairs against proportional shorts by
 * notional weight. Simple v1: net long notional vs net short notional —
 * each long pays pro-rata of total funding to shorts as a pool via sequential
 * pairwise legs (long i pays each short j proportional share).
 *
 * For skeleton honesty we use a simpler algorithm:
 * - Compute total long notional L and short notional S
 * - Matchable = min(L, S)
 * - Total transfer = |rate| * matchable
 * - Each long pays (longNotional/L) * total if L>0
 * - Each short receives (shortNotional/S) * total if S>0
 * - Legs: for each long, for each short, amount = longPay * shortShare
 *   (so sum of legs from a long = their full pay)
 */
export function planFundingSettlementWithShortfalls(input: FundingPlanInput): {
  legs: FundingLeg[];
  cappedShortfalls: FundingPlanShortfall[];
} {
  // Zero is a completed period outcome (no transfer). Bound still applies to
  // any non-zero rate — including the absurd `"1000000"` that used to charge
  // 1e6 × notional with no ceiling (C12 / BUILD-STOP D2).
  const rate = parseAmount(input.rate);
  if (rate === 0n) return { legs: [], cappedShortfalls: [] };
  assertFundingRateWithinBound(input.rate, input.maxAbsRate);

  const longs = input.positions.filter((p) => p.side === 'long');
  const shorts = input.positions.filter((p) => p.side === 'short');
  if (longs.length === 0 || shorts.length === 0) return { legs: [], cappedShortfalls: [] };

  const longN = longs.map((p) => ({ p, n: notionalQuote(p.size, p.entryPrice) }));
  const shortN = shorts.map((p) => ({ p, n: notionalQuote(p.size, p.entryPrice) }));
  const L = longN.reduce((a, x) => a + x.n, 0n);
  const S = shortN.reduce((a, x) => a + x.n, 0n);
  if (L <= 0n || S <= 0n) return { legs: [], cappedShortfalls: [] };

  const matchable = L < S ? L : S;
  const rateAbs = rate < 0n ? -rate : rate;
  const total = fundingAmount(matchable, rateAbs);
  if (total <= 0n) return { legs: [], cappedShortfalls: [] };

  // Positive rate: longs pay. Negative: shorts pay (flip sides).
  const payers = rate > 0n ? longN : shortN;
  const payees = rate > 0n ? shortN : longN;
  const payerPool = rate > 0n ? L : S;
  const payeePool = rate > 0n ? S : L;

  const legs: FundingLeg[] = [];
  const cappedShortfalls: FundingPlanShortfall[] = [];
  for (const { p: payer, n: pn } of payers) {
    const owed = (total * pn) / payerPool;
    if (owed <= 0n) continue;
    const payerShare = payer.margin !== undefined ? (payer.margin <= 0n ? 0n : owed < payer.margin ? owed : payer.margin) : owed;
    if (payerShare < owed) {
      let shortRemaining = owed - payerShare;
      for (const [i, entry] of payees.entries()) {
        const { p: payee, n: sn } = entry;
        const isLast = i === payees.length - 1;
        const shortPiece = isLast ? shortRemaining : ((owed - payerShare) * sn) / payeePool;
        if (shortPiece <= 0n) continue;
        shortRemaining -= shortPiece;
        cappedShortfalls.push({
          payerPositionId: payer.positionId,
          payeePositionId: payee.positionId,
          amount: shortPiece,
          reason: 'margin_capped',
        });
      }
    }
    if (payerShare <= 0n) continue;
    let remaining = payerShare;
    for (const [i, entry] of payees.entries()) {
      const { p: payee, n: sn } = entry;
      const isLast = i === payees.length - 1;
      const piece = isLast ? remaining : (payerShare * sn) / payeePool;
      if (piece <= 0n) continue;
      remaining -= piece;
      // (period, payer, payee) and nothing else. Each pair is emitted at most
      // once per plan, so this is already unique — and unlike a loop counter it
      // is the SAME key when the tick replays. See the header note.
      const fundingId = `${input.periodId}:${payer.positionId}:${payee.positionId}`;
      legs.push({
        payerPositionId: payer.positionId,
        payeePositionId: payee.positionId,
        amount: piece,
        call: {
          recipe: 'futuresFundingPay',
          input: {
            fundingId,
            payerUserId: payer.userId,
            payerPositionId: payer.positionId,
            payeeUserId: payee.userId,
            payeePositionId: payee.positionId,
            assetId: payer.marginAsset,
            amount: formatAmount(piece),
          },
        },
        key: `futures.funding:${fundingId}`,
      });
    }
  }

  // The invariant the ledger keys rest on, asserted where it lives.
  //
  // Uniqueness holds because payers and payees are disjoint by side and each
  // pair is visited once — but only as long as `positions` carries no duplicate
  // position id. Today that is guaranteed by a PRIMARY KEY two files away, in
  // another module, with nothing here that would notice if it stopped being
  // true. And the failure would be silent in the worst direction: the ledger
  // would dedupe the colliding leg away and take LESS than `applyFundingNets`
  // decrements from margin, so the row and the money disagree with no error.
  //
  // Cheaper to refuse the plan than to discover that in a reconcile.
  const keys = new Set(legs.map((l) => l.key));
  if (keys.size !== legs.length) {
    throw new Error(
      `funding plan for ${input.periodId} produced ${legs.length} legs under ${keys.size} distinct ledger keys — ` +
        `refusing to post a plan whose legs would silently dedupe against each other`,
    );
  }

  return { legs, cappedShortfalls };
}

export function planFundingSettlement(input: FundingPlanInput): FundingLeg[] {
  return planFundingSettlementWithShortfalls(input).legs;
}

/** Human-readable summary for logs / PR bodies. */
export function summarizeFundingPlan(legs: readonly FundingLeg[]): string {
  const total = legs.reduce((a, l) => a + l.amount, 0n);
  return `${legs.length} leg(s), total transfer ${formatAmount(total)}`;
}
