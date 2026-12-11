import { formatAmount, mul, parseAmount, type Amount } from '@intafaced/ledger-client';
import { postRecipeRequest, type PostRecipeCall } from '@intafaced/ledger-client/post-recipe';
import { assertFundingRateWithinBound } from './funding-rate-bound.js';

export interface FundingOpenPosition {
  positionId: string;
  userId: string;
  side: 'long' | 'short';
  size: Amount;
  entryPrice: Amount;
  marginAsset: string;
  margin?: Amount;
}

export interface FundingPlanInput {
  periodId: string;
  marketId: string;
  rate: string;
  maxAbsRate: string | null;
  positions: readonly FundingOpenPosition[];
}

export interface FundingLeg {
  call: PostRecipeCall;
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

export function notionalQuote(size: Amount, entryPrice: Amount): Amount {
  return mul(size, entryPrice, 'floor');
}

export function fundingAmount(notional: Amount, rateAbs: Amount): Amount {
  if (notional <= 0n || rateAbs <= 0n) return 0n;
  return mul(notional, rateAbs, 'floor');
}

const WIDEST_POSITION_ID = 'ffffffff-ffff-4fff-bfff-ffffffffffff';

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

export function planFundingSettlementWithShortfalls(input: FundingPlanInput): {
  legs: FundingLeg[];
  cappedShortfalls: FundingPlanShortfall[];
} {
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

export function summarizeFundingPlan(legs: readonly FundingLeg[]): string {
  const total = legs.reduce((a, l) => a + l.amount, 0n);
  return `${legs.length} leg(s), total transfer ${formatAmount(total)}`;
}
