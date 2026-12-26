import { ticks } from '../clock.js';
import { FULL_PAGE, holdOf, roomOf, weightOf } from '../venue/client.js';

/**
 * How long a record still takes. Nearly all of that is waiting for our share of the exchange's limit. So what is left to be asked is written
 * down here, one read after the other, and the time is what the exchange's reader would need for exactly these.
 */
export interface Read {
  /** What has to be free before it goes. A list nobody has seen yet can be a full page. */
  readonly hold: number;
  /** What it then costs. */
  readonly cost: number;
}
const MINUTE = 60_000;
const plain = (type: string): Read => ({ hold: weightOf(type), cost: weightOf(type) });
const times = (n: number, read: Read): Read[] => Array.from({ length: n }, () => read);

/**
 * One list from some moment on until nothing newer comes. A page begins with the end of the one before, so after the last row it is asked for
 * twice more. `isNew`: nobody has seen it, so its first page is held for a full one.
 */
function list(rows: number, room: number, isNew = false): Read[] {
  const page = (n: number, hold = holdOf(n, room)): Read => ({
    hold: Math.max(hold, weightOf('userFunding', n)),
    cost: weightOf('userFunding', n),
  });
  const first = Math.min(rows, FULL_PAGE);
  const head = page(first, isNew ? weightOf('userFunding') : undefined);
  if (rows === 0) return [head];
  return [head, ...times(Math.ceil((rows - first) / FULL_PAGE), page(FULL_PAGE)), page(1), page(0)];
}

/** What is known of an address when its lists are read, by what the reads after that go by. */
export interface Size {
  /** Rows a look reads once more in each list, and in the one of trades how many of them are pieces of TWAP orders. */
  readonly ledger: number;
  readonly funding: number;
  readonly fills: number;
  readonly twaps: number;
  readonly coins: number;
  /** Pieces of 20 days of one market in which funding was paid. */
  readonly rates: number;
  /** Transfers whose other side is looked up. */
  readonly transfers: number;
}
/** Perp venues beside the exchange's own. Each is one read more at every look. */
const PERP_VENUES = 8;
const snapshot = (venues: number): Read => {
  const points = ['webData2', 'userFees', 'portfolio'].reduce((sum, type) => sum + weightOf(type), venues * weightOf('clearinghouseState'));
  return { hold: points, cost: points };
};
const lists = (size: Size, room: number, isNew: boolean): Read[] =>
  [size.ledger, size.funding, size.fills, size.twaps].flatMap((rows) => list(rows, room, isNew));

/** One look: the exchange's own figures, everything that is new since, and what the address signed and staked. */
export const lookOf = (size: Size, room: number, venues = PERP_VENUES): Read[] => [
  snapshot(venues),
  ...lists(size, room, false),
  { hold: 40, cost: 40 },
  plain('delegatorHistory'),
  ...(size.twaps > 0 ? [plain('twapHistory')] : []),
];
export const LISTS_OF_MARKETS: readonly Read[] = times(3, plain('spotMeta'));
/** The first page of both lists of trades, to see where they begin now. */
export const beginningsOf = (size: Size, room: number): Read[] =>
  [size.fills, size.twaps].flatMap((rows) => list(Math.min(rows, FULL_PAGE), room).slice(0, 1));
export const lookupsOf = ({ coins, rates, transfers }: Size): Read[] => [
  ...times(coins, plain('candleSnapshot')),
  ...times(rates, { hold: weightOf('fundingHistory', 500), cost: weightOf('fundingHistory', 480) }),
  ...times(transfers, { hold: weightOf('userFunding', 20), cost: weightOf('userFunding', 1) }),
];
/** All of a record nobody has begun yet. */
const whole = (size: Size, room: number): Read[] => [
  plain('delegatorHistory'),
  ...lists(size, room, true),
  plain('approvedBuilders'),
  ...LISTS_OF_MARKETS,
  ...lookOf(size, room),
  ...lookupsOf(size),
];
/** What people are told before they ask: somebody with some twenty trades, and somebody with some hundred, coins and funding. */
export const TYPICAL = {
  small: { ledger: 1, funding: 40, fills: 22, twaps: 0, coins: 1, rates: 1, transfers: 0 },
  middle: { ledger: 5, funding: 1_200, fills: 240, twaps: 0, coins: 5, rates: 20, transfers: 2 },
} as const satisfies Record<string, Size>;
/** Reading what is new of an address that is followed. */
export const FOLLOWED: readonly Read[] = times(4, { hold: 30, cost: 21 });

/** How long the exchange's reader needs for these, one after the other, with nothing used up at the beginning. */
export function msFor(reads: readonly Read[], room: number): number {
  let now = 0;
  let spent: { readonly at: number; readonly cost: number }[] = [];
  for (const { hold, cost } of reads) {
    for (;;) {
      spent = spent.filter((s) => s.at + MINUTE > now);
      const [oldest] = spent;
      const used = spent.reduce((sum, s) => sum + Math.min(s.cost, room), 0);
      if (oldest === undefined || used + Math.min(hold, room) <= room) break;
      now = oldest.at + MINUTE;
    }
    // One that costs more than a minute has counts for as many minutes as it is worth.
    spent.push({ at: now + MINUTE * Math.max(0, cost / room - 1), cost });
  }
  return now;
}

interface Ahead {
  readonly reads: readonly Read[];
  /** Until when it waits before it asks anything. */
  readonly until: number;
}
const costOf = (reads: readonly Read[]): number => reads.reduce((sum, { cost }) => sum + cost, 0);

export class Pace {
  /** Null: it is being read, and nobody knows how much there is. */
  private readonly ahead = new Map<string, Ahead | null>();
  constructor(private readonly perMinute: number | null) {}
  /** What one minute has for these reads. */
  get room(): number {
    return roomOf(this.perMinute);
  }

  /** It has begun, and its lists can have any number of pages. */
  begins(id: string): void {
    this.ahead.set(id, null);
  }
  /** From here on it needs these, and first waits for so long. */
  expects(id: string, reads: readonly Read[], waitMs = 0): void {
    this.ahead.set(id, { reads, until: ticks() + waitMs });
  }
  paid(id: string, points: number): void {
    const was = this.ahead.get(id);
    if (was === undefined || was === null) return;
    const reads = [...was.reads];
    for (let left = points; left > 0;) {
      const [next] = reads;
      if (next === undefined) break;
      if (next.cost > left) reads[0] = { hold: Math.max(next.hold - left, 0), cost: next.cost - left };
      else reads.shift();
      left -= next.cost;
    }
    this.ahead.set(id, { ...was, reads });
  }
  done(id: string): void {
    this.ahead.delete(id);
  }

  /** Whatever was counted for this address. */
  forget(address: string): void {
    for (const id of this.ahead.keys()) if (id === address || id.startsWith(`${address} `)) this.ahead.delete(id);
  }

  /**
   * Minutes until these are done, beside all that is going on. Whoever used the least goes first, so of others only as much counts as they
   * use meanwhile.
   */
  private minutes(reads: readonly Read[], waitMs: number, id?: string): number | null {
    if (this.perMinute === null) return null;
    const own = costOf(reads);
    const others = [...this.ahead].reduce(
      (sum, [other, left]) => (other === id ? sum : sum + (left === null ? own : Math.min(costOf(left.reads), own))),
      0,
    );
    const alone = msFor(reads, this.room);
    return Math.max(1, Math.ceil((waitMs + (own === 0 ? 0 : (alone * (own + others)) / own)) / MINUTE));
  }
  /** Of a record that is not begun yet, for an address of this size. */
  minutesFor(size: Size): number | null {
    return this.minutes(whole(size, this.room), 0);
  }
  /** Null: as long as its lists are being read nobody knows. */
  minutesLeft(id: string): number | null {
    const own = this.ahead.get(id);
    return own === undefined || own === null ? null : this.minutes(own.reads, Math.max(0, own.until - ticks()), id);
  }
  /** Whether another record is being made. What we read by ourselves for addresses that are followed goes by the address alone. */
  hasOthers(id: string): boolean {
    return [...this.ahead.keys()].some((other) => other !== id && other.includes(' '));
  }
}
