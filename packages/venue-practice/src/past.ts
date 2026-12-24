import { abs, compare, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { AddressReader, RealCoins, RealFill, RealFunding, RealLines, RealPoint } from '@intafaced/address-reader';
import { COPIED, type AccountCopyPast, type UserVenueFill, type UserVenueFundingPayment } from '@intafaced/venue-contracts';
import { hourOf } from './account.js';
import { coinSymbol } from './coins.js';
import { DOLLAR, OWNABLE } from './copy.js';
import { ASSET } from './engine.js';
import { symbolOf } from './market.js';

export type PastReads = Pick<AddressReader, 'coins' | 'fills' | 'funding' | 'points'>;

export interface PastPoint {
  readonly at: number;
  readonly value: Amount;
  readonly pnl: Amount;
}

/** What happened there before the copy, in the words of this exchange. None of it moved a dollar here. */
export interface Past {
  readonly told: AccountCopyPast;
  readonly fills: readonly UserVenueFill[];
  readonly fundings: readonly UserVenueFundingPayment[];
  readonly points: readonly PastPoint[];
}

export interface Unread {
  readonly no: number;
  readonly address: string;
  /** When it was read. Up to here it happened there, and from here on it happens on the copy, however long the person took for their yes. */
  readonly at: Date;
  /** What the copy was worth when it opened, and what it counted as made then. The line from before ends there. */
  readonly begins: { readonly value: Amount; readonly pnl: Amount } | null;
}

export interface PastsDeps {
  readonly now: () => number;
  /** Copies whose past isn't here yet, those made last first. */
  readonly missing: () => readonly Unread[];
  /** Writes it all at once, and once only. */
  readonly keep: (no: number, past: Past) => void;
  readonly cloidOf: (no: number, orderId: string) => string;
  readonly warn: (message: string) => void;
}

const DAY_MS = 86_400_000;
/** Where the exchange tells of no trade at all. */
const FUNDING_DAYS = 30;
const AGAIN_MS = 60_000;
const TRIES = 5;

/**
 * Reads what happened on a public account before it was copied, one account after the other. It stands beside what happens here and never in it:
 * no fee tier, no daily limit and no notice looks at it. A stop at any moment leaves an account without its past, and the next start reads it.
 */
export class AccountPasts {
  private running = false;
  private againAt = 0;
  private readonly failed = new Map<number, { readonly tries: number; readonly againAt: number }>();

  constructor(
    private readonly reads: PastReads,
    private readonly deps: PastsDeps,
  ) {}

  /** What to say while it isn't here. */
  notHere(no: number): 'coming' | 'missing' {
    return (this.failed.get(no)?.tries ?? 0) >= TRIES ? 'missing' : 'coming';
  }

  /** Somebody made a copy. */
  wake(): void {
    this.againAt = 0;
    this.tick();
  }

  tick(): void {
    if (this.running || this.deps.now() < this.againAt) return;
    this.running = true;
    void this.work().finally(() => (this.running = false));
  }

  private next(): Unread | null {
    const now = this.deps.now();
    let soonest = Number.POSITIVE_INFINITY;
    for (const one of this.deps.missing()) {
      const { tries, againAt } = this.failed.get(one.no) ?? { tries: 0, againAt: 0 };
      if (tries >= TRIES) continue;
      if (againAt <= now) return one;
      soonest = Math.min(soonest, againAt);
    }
    this.againAt = soonest;
    return null;
  }

  private async work(): Promise<void> {
    for (let one = this.next(); one; one = this.next()) {
      const { no } = one;
      try {
        this.deps.keep(no, await this.read(one));
        this.failed.delete(no);
      } catch (error) {
        const tries = (this.failed.get(no)?.tries ?? 0) + 1;
        this.failed.set(no, { tries, againAt: this.deps.now() + AGAIN_MS * 2 ** (tries - 1) });
        this.deps.warn(`the past of a copy was not read: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private async read({ no, address, at, begins }: Unread): Promise<Past> {
    const [points, fills, coins] = await Promise.all([this.reads.points(address), this.reads.fills(address), this.reads.coins()]);
    // As far back as the trades: what one of them came to is wrong without the funding it paid.
    const since = fills.fromMs ?? fills.lines[0]?.atMs ?? at.getTime() - FUNDING_DAYS * DAY_MS;
    const funding = await this.reads.funding(address, since);
    return pastOf({ points, fills, coins, funding }, { at, begins, cloidOf: (id) => this.deps.cloidOf(no, id) });
  }
}

interface RealPast {
  readonly points: readonly RealPoint[];
  readonly fills: RealLines<RealFill>;
  readonly coins: RealCoins;
  readonly funding: RealLines<RealFunding>;
}

const when = (ms: number | null): Date | null => (ms === null ? null : new Date(ms));

export function pastOf(
  { points, fills, coins, funding }: RealPast,
  into: Pick<Unread, 'at' | 'begins'> & { readonly cloidOf: (orderId: string) => string },
): Past {
  const until = into.at.getTime();
  const before = <T extends { readonly atMs: number }>(rows: readonly T[]): T[] => rows.filter(({ atMs }) => atMs <= until);
  const listed = before(fills.lines);
  const made = listed.flatMap((fill): UserVenueFill[] => {
    const pair = coins.pairs.get(fill.coin);
    const coin = pair && pair.paidIn === DOLLAR ? OWNABLE.get(pair.token) : undefined;
    // A coin that nobody can own here, or a market paid in another dollar: its sums would stand among dollars.
    if (pair ? coin === undefined : fill.feeCoin !== ASSET) return [];
    return [
      {
        fillId: `${COPIED}${fill.id}:${fill.side}`,
        venueClientOrderId: into.cloidOf(fill.orderId),
        symbol: coin === undefined ? symbolOf(fill.coin) : coinSymbol(coin),
        side: fill.side,
        price: fill.price,
        amount: fill.size,
        role: fill.taker ? 'taker' : 'maker',
        venueFee: fill.fee,
        // Whoever brought that order there earned its part of the fee. Nobody here did.
        builderFee: ZERO,
        feeAsset: coin === undefined || fill.feeCoin === ASSET ? ASSET : coin,
        realisedPnl: coin === undefined ? fill.made : null,
        filledAt: new Date(fill.atMs),
        ...(coin === undefined ? { positionBefore: fill.before } : {}),
        ...(fill.liquidates ? { origin: 'liquidation' as const } : {}),
      },
    ];
  });
  // The copy pays for every full hour after the one it was read in (`fundedThrough`), so exactly those hours are left out here.
  const paid = funding.lines
    .filter(({ atMs }) => hourOf(atMs) <= hourOf(until))
    .map((one): UserVenueFundingPayment => ({
      paymentId: `${COPIED}${one.coin}:${one.atMs}`,
      symbol: symbolOf(one.coin),
      side: one.size < ZERO ? 'short' : 'long',
      size: abs(one.size),
      markPrice: null,
      rate: one.rate,
      amount: one.amount,
      asset: ASSET,
      periodAt: new Date(one.atMs),
    }));
  return {
    told: {
      state: 'here',
      trades: made.length,
      tradesFrom: when(fills.fromMs),
      fundingFrom: when(funding.fromMs),
      left: listed.length - made.length,
    },
    fills: made,
    fundings: paid,
    points: lineTo(before(points), into.begins),
  };
}

/**
 * What the account was worth, up to where the copy begins. The exchange counts vaults, staking and coins too that didn't come along, so what is
 * more than the copy is taken off all along. Where nothing would be left the line isn't known and begins later.
 */
function lineTo(points: readonly RealPoint[], begins: Unread['begins']): PastPoint[] {
  const last = points.at(-1);
  if (!last || !begins) return [];
  const more = sub(last.worth, begins.value);
  const off = compare(abs(more) * 100n, abs(last.worth)) > 0 ? more : ZERO;
  const line = points.map(({ atMs, worth, made }) => ({ at: atMs, value: sub(worth, off), pnl: begins.pnl + made }));
  return line.slice(line.findLastIndex(({ value }) => value < ZERO) + 1);
}
