import { averageOf, runEntry, runExit, tradeFiguresOf, tradeRunsOf, type TradeDeal, type TradeRun } from '@intafaced/venue-contracts';
import { ZERO, dec, decOrNull, str } from '../../../data/decimal';
import { VENUE_FILLS_KEPT, moneyUnit } from '../venue/venue-fill-result';
import type { AccountRecord, VenueFill } from '../venue-api';
import { restingExits } from '../screen/futures/exit-figures';
import { stopOf } from '../screen/futures/position-urgency';
import { shortPrice, type Claim } from './code';

/** One trade of one market, from the fill that opened it to the one that left none of it. */
export type Run = TradeRun & { readonly market: string };

function dealOf(fill: VenueFill): TradeDeal | null {
  const amount = dec(fill.amount);
  const price = dec(fill.price);
  const venueFee = dec(fill.venueFee);
  const builderFee = dec(fill.builderFee);
  const positionBefore = dec(fill.positionBefore);
  if (amount === null || price === null || venueFee === null || builderFee === null || positionBefore === null) return null;
  const { side } = fill;
  return {
    side,
    amount,
    price,
    venueFee,
    builderFee,
    feeAsset: moneyUnit(fill.feeAsset),
    filledAt: new Date(fill.filledAt),
    positionBefore,
  };
}

/** Every trade in one market whose opening is in these fills, oldest first. */
export const runsOf = (fills: readonly VenueFill[], market: string): Run[] =>
  tradeRunsOf(fills.filter((fill) => fill.symbol === market).map((fill) => ({ at: Date.parse(fill.filledAt), deal: dealOf(fill) }))).map(
    (run) => ({ ...run, market }),
  );

export function claimOf(run: Run, whose: Pick<Claim, 'venue' | 'owner'>): Claim {
  const exit = runExit(run);
  return {
    venue: whose.venue,
    owner: whose.owner.toLowerCase(),
    market: run.market,
    side: run.side,
    openedAt: run.openedAt,
    size: str(run.closedAt === null ? run.held : run.outSize),
    entry: shortPrice(runEntry(run)),
    exit: exit === null ? null : shortPrice(exit),
  };
}

export interface SharedTrade {
  readonly market: string;
  readonly side: 'long' | 'short';
  readonly openedAt: string;
  readonly closedAt: string | null;
  /** What is held now, or all of it once it is closed. */
  readonly size: string;
  readonly entry: string;
  readonly exit: string | null;
  /** What a closed trade made or lost of what it cost, after its fees when `afterFees`. Funding isn't in it. */
  readonly result: string | null;
  readonly afterFees: boolean;
  /** What the sender did after sharing it, while it was open. */
  readonly since: { readonly added: string | null; readonly closed: string | null; readonly at: string } | null;
  /** `late`: the exchange would close the position by force before it reaches this price. */
  readonly stop: {
    readonly price: string;
    readonly part: { readonly covers: string; readonly of: string } | null;
    readonly late: boolean;
  } | null;
  readonly target: string | null;
}

export type Looked = { is: 'trade'; trade: SharedTrade } | { is: 'not_on_record' } | { is: 'too_far_back' } | { is: 'unread' };

/** After which step the trade stood as the link says; -1 when it never did. */
function momentOf(run: Run, claim: Claim): number {
  if (claim.exit !== null) {
    const was = claimOf(run, claim);
    return was.exit === claim.exit && was.entry === claim.entry && was.size === claim.size ? run.steps.length - 1 : -1;
  }
  return run.steps.findLastIndex(
    ({ held, cost }) => held > ZERO && str(held) === claim.size && shortPrice(averageOf(cost, held)) === claim.entry,
  );
}

/** The only way from a link to figures. `record` holds everything from the claimed opening on: each figure comes from the exchange's record, and the link only says which trade. */
export function lookUp(claim: Claim, record: AccountRecord): Looked {
  const run = runsOf(record.fills, claim.market).find((one) => one.openedAt === claim.openedAt && one.side === claim.side);
  if (!run) return { is: record.fills.length >= VENUE_FILLS_KEPT ? 'too_far_back' : 'not_on_record' };
  const position = record.positions.find((one) => one.symbol === run.market && dec(one.size) !== ZERO) ?? null;
  const open = run.closedAt === null;
  const at = momentOf(run, claim);
  if (run.torn) return { is: 'unread' };
  if (at < 0) return { is: 'not_on_record' };
  if (open && (position === null || position.side !== run.side || dec(position.size) !== run.held)) return { is: 'unread' };
  const figures = tradeFiguresOf(run, at);
  const held = open ? position : null;
  const stop = held && stopOf(held, { protections: [], fills: null, resting: record.openOrders });
  const targets = held ? restingExits(held, record.openOrders, 'take_profit').flatMap((o) => dec(o.trigger?.price) ?? []) : [];
  const nearest = targets.sort((a, b) => (a < b === (run.side === 'long') ? -1 : 1))[0];
  return {
    is: 'trade',
    trade: {
      market: run.market,
      side: run.side,
      openedAt: new Date(run.openedAt).toISOString(),
      closedAt: run.closedAt === null ? null : new Date(run.closedAt).toISOString(),
      size: str(figures.size),
      entry: str(figures.entry),
      exit: decOrNull(figures.exit),
      result: decOrNull(figures.result),
      afterFees: figures.afterFees,
      since: figures.since && {
        added: decOrNull(figures.since.added),
        closed: decOrNull(figures.since.closed),
        at: new Date(figures.since.at).toISOString(),
      },
      stop: stop?.kind === 'set' ? { price: stop.price, part: stop.part, late: stop.late !== null } : null,
      target: nearest === undefined ? null : str(nearest),
    },
  };
}
