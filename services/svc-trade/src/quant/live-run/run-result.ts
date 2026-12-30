import type { z } from 'zod';
import type { strategyRunResultSchema } from '@intafaced/contracts/trade-strategy-runs-procedures';
import { add, compare, div, formatAmount, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from '@intafaced/venue-contracts';
import { tradeIdOf, type Copied, type SignalOrder } from './signal-store.js';
import type { LiveRunEndReason } from './store.js';
import { coinOf } from './trader-copy.js';

type Fill = Pick<UserVenueFill, 'symbol' | 'side' | 'amount' | 'price' | 'venueFee' | 'builderFee' | 'filledAt'>;

export interface RunTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly openedAt: Date;
  readonly openPrice: Amount;
  readonly closedAt: Date | null;
  readonly closePrice: Amount | null;
  readonly fees: Amount;
  /** After its fees, to the last digit. Null: it is still open. */
  readonly net: Amount | null;
  /** What came in for it less what went out, fees included, and what is still held of it, below zero for a short. Both add up to `net` once closed. */
  readonly flow: Amount;
  readonly held: Amount;
}

interface Running {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly openedAt: Date;
  held: Amount;
  bought: Amount;
  paid: Amount;
  sold: Amount;
  got: Amount;
  fees: Amount;
}

const average = (money: Amount, size: Amount): Amount => (compare(size, ZERO) === 0 ? ZERO : div(money, size, 'half-up'));

function tradeOf(t: Running, closedAt: Date | null): RunTrade {
  const isLong = t.side === 'long';
  const flow = sub(sub(t.got, t.paid), t.fees);
  const [size, closed] = isLong ? [t.bought, t.sold] : [t.sold, t.bought];
  return {
    symbol: t.symbol,
    side: t.side,
    size,
    openedAt: t.openedAt,
    openPrice: isLong ? average(t.paid, size) : average(t.got, size),
    closedAt,
    closePrice: closedAt === null ? null : isLong ? average(t.got, closed) : average(t.paid, closed),
    fees: t.fees,
    net: closedAt === null ? null : flow,
    flow,
    held: sub(t.bought, t.sold),
  };
}

/** The fills of an account that began flat, as trades: from nothing to something and back to nothing. A run never turns a position in one order. */
export function tradesOf(fills: readonly Fill[]): readonly RunTrade[] {
  const running = new Map<string, Running>();
  const all: RunTrade[] = [];
  for (const f of fills.toSorted((x, y) => x.filledAt.getTime() - y.filledAt.getTime())) {
    const t: Running = running.get(f.symbol) ?? {
      symbol: f.symbol,
      side: f.side === 'buy' ? 'long' : 'short',
      openedAt: f.filledAt,
      held: ZERO,
      bought: ZERO,
      paid: ZERO,
      sold: ZERO,
      got: ZERO,
      fees: ZERO,
    };
    const money = mul(f.price, f.amount);
    if (f.side === 'buy') [t.bought, t.paid] = [add(t.bought, f.amount), add(t.paid, money)];
    else [t.sold, t.got] = [add(t.sold, f.amount), add(t.got, money)];
    t.fees = add(t.fees, add(f.venueFee, f.builderFee));
    t.held = t.side === 'long' ? sub(t.bought, t.sold) : sub(t.sold, t.bought);
    if (compare(t.held, ZERO) > 0) {
      running.set(f.symbol, t);
      continue;
    }
    running.delete(f.symbol);
    all.push(tradeOf(t, f.filledAt));
  }
  return [...all, ...[...running.values()].map((t) => tradeOf(t, null))].toSorted((x, y) => x.openedAt.getTime() - y.openedAt.getTime());
}

type CopiedOut = NonNullable<z.input<typeof strategyRunResultSchema>['copied']>;
type Why = CopiedOut['orders'][number]['why'];
const BY_A_LIMIT: ReadonlySet<LiveRunEndReason> = new Set(['daily_loss', 'total_loss', 'person_daily_loss']);
const BY_THEM: ReadonlySet<LiveRunEndReason> = new Set(['user_stop', 'liquidated', 'account_frozen']);
/** What closed a position when the run ended. */
const whyEnded = (end: LiveRunEndReason | null): Why =>
  end === null ? 'you' : BY_A_LIMIT.has(end) ? 'limit' : BY_THEM.has(end) ? 'you' : 'ended';

/** What a run did for each trade of the trader it follows, each fill with the trade of theirs it answers, or with what else closed it. */
export function copiedOf({
  followId,
  money,
  fills,
  funding,
  orders,
  notes,
  nameOf,
  end,
}: {
  readonly followId: string;
  readonly money: Amount;
  readonly fills: readonly UserVenueFill[];
  readonly funding: readonly { readonly periodAt: Date; readonly amount: Amount }[];
  readonly orders: readonly SignalOrder[];
  readonly notes: readonly Copied[];
  /** The name an order has at the exchange. */
  readonly nameOf: (key: string) => string;
  readonly end: LiveRunEndReason | null;
}): CopiedOut {
  const answers = new Map<string, { readonly id: string | null; readonly why: Why }>();
  for (const { actionKey, kind, reduceOnly } of orders) {
    const id = kind === 'strategy' ? tradeIdOf(followId, actionKey) : null;
    answers.set(nameOf(reduceOnly ? actionKey : `${actionKey}:entry`), { id, why: id === null ? whyEnded(end) : null });
    if (!reduceOnly) answers.set(nameOf(`${actionKey}:stop_loss`), { id: null, why: 'stop' });
  }
  const noted = new Set(notes.map((one) => one.tradeId));
  const lost = orders.flatMap(({ actionKey, reduceOnly, state, symbol, settledAt, createdAt }) => {
    const id = reduceOnly || state !== 'refused' ? null : tradeIdOf(followId, actionKey);
    return id === null || noted.has(id)
      ? []
      : [{ tradeId: id, symbol, at: settledAt ?? createdAt, isSent: false, why: 'its order was taken back or refused' }];
  });
  const told = ({ tradeId, symbol, at, why }: Copied) => ({ id: tradeId, market: coinOf(symbol), at: at.toISOString(), why });
  return {
    money: formatAmount(money),
    orders: fills.map(({ venueClientOrderId, symbol, side, amount, price, venueFee, builderFee, filledAt }) => ({
      ...((venueClientOrderId && answers.get(venueClientOrderId)) || { id: null, why: 'you' as const }),
      market: coinOf(symbol),
      side,
      size: formatAmount(amount),
      price: formatAmount(price),
      fee: formatAmount(add(venueFee, builderFee)),
      at: filledAt.toISOString(),
    })),
    funding: funding.map(({ periodAt, amount }) => ({ at: periodAt.toISOString(), amount: formatAmount(amount) })),
    unsent: [...notes.filter((one) => !one.isSent), ...lost].map(told),
    smaller: notes.filter((one) => one.isSent).map(told),
  };
}
