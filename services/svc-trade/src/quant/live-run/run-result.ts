import { add, compare, div, mul, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueFill } from '@intafaced/venue-contracts';

type Fill = Pick<UserVenueFill, 'symbol' | 'side' | 'amount' | 'price' | 'venueFee' | 'builderFee' | 'settlementAdjustment' | 'filledAt'>;

export interface RunTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly size: Amount;
  readonly openedAt: Date;
  readonly openPrice: Amount;
  readonly closedAt: Date | null;
  readonly closePrice: Amount | null;
  readonly fees: Amount;
  /** The exchange closed it by force: what it covered of the loss, above zero, or kept of the money behind it, below zero. */
  readonly settled: Amount;
  /** After its fees and with `settled`, to the last digit. Null: it is still open. */
  readonly net: Amount | null;
  /** What came in for it less what went out, fees and `settled` included, and what is still held of it, below zero for a short. Both add up to `net` once closed. */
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
  settled: Amount;
}

const average = (money: Amount, size: Amount): Amount => (compare(size, ZERO) === 0 ? ZERO : div(money, size, 'half-up'));

function tradeOf(t: Running, closedAt: Date | null): RunTrade {
  const isLong = t.side === 'long';
  const flow = add(sub(sub(t.got, t.paid), t.fees), t.settled);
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
    settled: t.settled,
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
      settled: ZERO,
    };
    const money = mul(f.price, f.amount);
    if (f.side === 'buy') [t.bought, t.paid] = [add(t.bought, f.amount), add(t.paid, money)];
    else [t.sold, t.got] = [add(t.sold, f.amount), add(t.got, money)];
    t.fees = add(t.fees, add(f.venueFee, f.builderFee));
    t.settled = add(t.settled, f.settlementAdjustment ?? ZERO);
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
