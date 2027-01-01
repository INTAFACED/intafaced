/** What is known of a trader who is followed now, and what follows from the next reading of them. It reads nothing itself. */
import { begins, heard, isFuture, missed, type Copied, type Trade } from '@intafaced/follow-sum';
import { abs, formatAmount, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { z } from 'zod';
import type { StandingReading, TradesReading } from './source.js';

/** The exchange writes a trade down some moments after it was made. What it tells of the last while is read again, and each trade counts once. */
const OVERLAP_MS = 60_000;
/** After such a silence a position that looks the same may be another one: the trades in between are asked for. */
const SILENCE_MS = 30_000;
/** So long a change without a trade that explains it is a list that comes late. After that nobody knows what they did. */
const UNEXPLAINED_MS = 20_000;
/** Below a dollar, with nothing open, for so long: the money went somewhere else. */
const EMPTY_MS = 10 * 60_000;
const DOLLAR = parseAmount('1');

export interface Live {
  /** When the first reading was. What they did before that is their own. */
  readonly sinceMs: number;
  /** Up to here everything the trader did is in it. */
  readonly readMs: number;
  /** The number of their newest trade. */
  readonly n: number;
  /** What stood behind their futures at that moment. Null: nobody can say. */
  readonly theirMoney: Amount | null;
  readonly emptySinceMs: number | null;
  readonly coins: ReadonlyMap<string, Copied>;
  /** The newest price of each market that somebody holds. */
  readonly prices: ReadonlyMap<string, Amount>;
  /** The trades of the last while, which the next answer tells again. */
  readonly known: ReadonlyMap<string, number>;
  /** Markets that were given up lately, and when. A trade from before that which the exchange tells later is in what they held then. */
  readonly gaveUp: ReadonlyMap<string, number>;
  /**
   * What came to their money or left it, up to `movesUntilMs`, the oldest first. Null: nobody knows how much. Only what an open question still needs
   * stays, and what the same questions need stands together in one line, so there are never more of them than markets that somebody added in.
   */
  readonly moved: readonly Moved[];
  /** Up to here the exchange tells no more of them than is in `moved`. Zero: an earlier version wrote it down. */
  readonly movesUntilMs: number;
  /** Markets where a reading and their trades don't fit together, and since when. */
  readonly unexplained: ReadonlyMap<string, number>;
}
interface Moved {
  readonly atMs: number;
  readonly amount: Amount | null;
}
export interface Heard {
  readonly n: number;
  /** The exchange's own number of the trade. */
  readonly fill: string;
  readonly coin: string;
  readonly side: 'buy' | 'sell';
  readonly price: Amount;
  readonly size: Amount;
  readonly atMs: number;
  /** What is clear without the follower's money: out with them, or left alone. Null: it is worked out when somebody asks. */
  readonly want: Amount | null;
  readonly why: Copied['why'];
}

export const moneyOf = ({ kept, dollars, futures }: StandingReading): Amount | null =>
  kept === null ? null : parseAmount(kept === 'apart' ? futures : dollars);
const openOf = (now: StandingReading) =>
  new Map(
    now.open
      .filter(({ coin }) => isFuture(coin))
      .map(({ coin, size, price }) => [coin, { size: parseAmount(size), price: parseAmount(price) }]),
  );
const pricesOf = (now: StandingReading, before: ReadonlyMap<string, Amount> = new Map()) =>
  new Map([...before, ...[...openOf(now)].map(([coin, { price }]) => [coin, price] as const)]);

/** The first reading: whatever they hold now was there before the follower came. */
export const firstOf = (now: StandingReading): Live => ({
  sinceMs: now.atMs,
  readMs: now.atMs,
  n: 0,
  theirMoney: moneyOf(now),
  emptySinceMs: null,
  coins: new Map([...openOf(now)].map(([coin, { size, price }]) => [coin, begins(size, now.atMs, price)])),
  prices: pricesOf(now),
  known: new Map(),
  gaveUp: new Map(),
  moved: [],
  movesUntilMs: now.atMs,
  unexplained: new Map(),
});

/**
 * From when on their trades have to be read. Always, also when they hold what they held: whoever got in and out again between two readings looks the same,
 * and these trades would come only with the next change. They are at hand where a trader is followed, so asking costs nothing.
 */
export function asksFor({ coins, readMs, movesUntilMs }: Live): { readonly fromMs: number; readonly movesFromMs: number } {
  const adds = [...coins.values()].flatMap((one) => (one.adds ? [one.adds.atMs] : []));
  return { fromMs: Math.max(0, readMs - OVERLAP_MS), movesFromMs: movesUntilMs || Math.min(readMs, ...adds) };
}

/** All that is known of what came or left: what is kept, and what this answer tells of the time after that. */
function movesOf({ moved, movesUntilMs }: Live, now: StandingReading, { moves }: TradesReading): readonly Moved[] {
  // More than one answer tells, so at some moment since then more came than anybody knows.
  if (moves === null) return [...moved, { atMs: now.atMs, amount: null }];
  const later = moves
    .filter(({ atMs }) => atMs > movesUntilMs)
    .map(({ atMs, futures, dollars }) => {
      const amount = now.kept === 'apart' ? futures : dollars;
      return { atMs, amount: amount === null ? null : abs(parseAmount(amount)) };
    });
  return [...moved, ...later];
}
/** What came or left since a moment, both ways added up. Null: something did, and nobody knows how much. */
const cameSince = (moves: readonly Moved[], afterMs: number): Amount | null =>
  moves.reduce<Amount | null>(
    (all, { atMs, amount }) => (atMs <= afterMs ? all : all === null || amount === null ? null : all + amount),
    ZERO,
  );
/** What the next reading still needs of them. The exchange can tell one some moments late, so those of the last while are asked for again. */
function keptMoves(moves: readonly Moved[], coins: ReadonlyMap<string, Copied>, untilMs: number): Moved[] {
  // Since when somebody will ask: since they added last, or since the trade that will count as that once it is decided.
  const since = [...coins.values()].flatMap((one) => [...(one.adds ? [one.adds.atMs] : []), ...(one.grew ? [one.atMs] : [])]);
  const byQuestions = new Map<number, Moved>();
  for (const { atMs, amount } of moves) {
    const asks = since.filter((afterMs) => afterMs < atMs).length;
    if (atMs > untilMs || asks === 0) continue;
    const last = byQuestions.get(asks);
    byQuestions.set(asks, {
      atMs: Math.max(atMs, last?.atMs ?? 0),
      amount: amount === null || last?.amount === null ? null : amount + (last?.amount ?? ZERO),
    });
  }
  return [...byQuestions.values()].sort((a, b) => a.atMs - b.atMs);
}

/**
 * What is known after a reading. `trades` were read after `now`, so they may tell of more than it. `waits`: the two don't fit together yet, and nothing
 * counts until they do. After some seconds without an explanation the market is given up: what is held there goes.
 */
export function next(
  live: Live,
  now: StandingReading,
  trades: TradesReading | null,
): { readonly live: Live; readonly heard: readonly Heard[] } | { readonly waits: Live } {
  const open = openOf(now);
  const theirMoney = moneyOf(now);
  const isEmpty = theirMoney !== null && theirMoney < DOLLAR && open.size === 0;
  const same = {
    readMs: now.atMs,
    theirMoney,
    emptySinceMs: isEmpty ? (live.emptySinceMs ?? now.atMs) : null,
    prices: pricesOf(now, live.prices),
  };
  if (trades === null) return { live: { ...live, ...same }, heard: [] };
  // What they had just before their trade. After a silence nobody knows that any more, and what they have now is the nearest.
  const before = now.atMs - live.readMs <= SILENCE_MS ? live.theirMoney : theirMoney;
  const coins = new Map(live.coins);
  const told: Heard[] = [];
  const known = new Map([...live.known].filter(([, atMs]) => atMs >= now.atMs - 2 * OVERLAP_MS));
  const gaveUp = new Map([...live.gaveUp].filter(([, atMs]) => atMs >= now.atMs - 2 * OVERLAP_MS));
  let { n } = live;
  const moves = movesOf(live, now, trades);
  const unexplained = new Map<string, number>();
  const fresh = (trades.fills ?? []).filter(
    ({ id, coin, atMs }) => isFuture(coin) && !live.known.has(id) && atMs > (live.gaveUp.get(coin) ?? live.sinceMs),
  );
  for (const coin of new Set([...live.coins.keys(), ...open.keys(), ...fresh.map((fill) => fill.coin)])) {
    let one: Copied = coins.get(coin) ?? begins(ZERO, live.readMs, ZERO);
    const is = open.get(coin)?.size ?? ZERO;
    /** What they hold now has to be in here: what they held before, unless they have traded since, and what each trade left them with. */
    const past = [{ theirs: one.theirs, untilMs: Number.POSITIVE_INFINITY }];
    // More than one answer tells: then nobody has seen what they did in this market either.
    let isBroken = trades.fills === null;
    const mine: Heard[] = [];
    for (const { id, side, price, size, before: had, atMs } of fresh.filter((fill) => fill.coin === coin)) {
      if (parseAmount(had) !== one.theirs) {
        isBroken = true;
        break;
      }
      const came = one.adds ? cameSince(moves, one.adds.atMs) : ZERO;
      const trade: Trade = {
        side,
        price: parseAmount(price),
        size: parseAmount(size),
        before: one.theirs,
        atMs,
        theirMoney: before,
        // More than all they had: whatever was worked out before that says nothing any more.
        came: came ?? before ?? ZERO,
      };
      one = heard(one, trade, n + mine.length + 1);
      // Only a trade after `now` leaves room for what they held before it.
      const last = past.at(-1);
      if (last) last.untilMs = atMs;
      past.push({ theirs: one.theirs, untilMs: Number.POSITIVE_INFINITY });
      mine.push({ n: one.n, fill: id, coin, side, price: trade.price, size: trade.size, atMs, want: one.want, why: one.why });
      known.set(id, atMs);
    }
    if (isBroken || !past.some(({ theirs, untilMs }) => theirs === is && untilMs >= now.atMs)) {
      // Counted from when it was first seen: after a gap the first answer may simply be a moment ahead of the trades.
      const sinceMs = live.unexplained.get(coin) ?? now.atMs;
      if (now.atMs - sinceMs <= UNEXPLAINED_MS) {
        unexplained.set(coin, sinceMs);
        continue;
      }
      n += 1;
      coins.set(coin, missed(coins.get(coin) ?? begins(ZERO, live.readMs, ZERO), is, { atMs: now.atMs, n }));
      gaveUp.set(coin, now.atMs);
      for (const fill of fresh.filter((fill) => fill.coin === coin)) known.set(fill.id, fill.atMs);
      continue;
    }
    n += mine.length;
    told.push(...mine);
    coins.set(coin, one);
  }
  if (unexplained.size) return { waits: { ...live, unexplained } };
  const movesUntilMs = trades.moves === null ? now.atMs : Math.max(live.movesUntilMs, now.atMs - OVERLAP_MS);
  const moved = keptMoves(moves, coins, movesUntilMs);
  return { live: { ...live, ...same, n, coins, known, gaveUp, moved, movesUntilMs, unexplained }, heard: told };
}

export const isEmptied = ({ emptySinceMs, readMs }: Live): boolean => emptySinceMs !== null && readMs - emptySinceMs >= EMPTY_MS;

// Written down

const Money = z.string().transform((value) => parseAmount(value));
const Whole = z.string().transform((value) => BigInt(value));
const part = z.object({ money: Whole, worth: Whole });
const copiedSchema = z.object({
  theirs: Money,
  follows: z.boolean(),
  part: part.nullable(),
  adds: part.extend({ atMs: z.number() }).nullable(),
  n: z.number(),
  // What an earlier version wrote down doesn't have it: then any opening in that market counts for it.
  began: z.number().default(0),
  atMs: z.number(),
  price: Money,
  grew: z.object({ before: Money, theirMoney: Money.nullable(), came: Money }).nullable(),
  want: Money.nullable(),
  // What an earlier version wrote down doesn't have it. Then nothing counts as lost until the trader's next trade.
  meant: z
    .string()
    .default('0')
    .transform((value) => parseAmount(value)),
  why: z.enum(['before_you', 'too_small', 'limited', 'money_unknown', 'too_late', 'closed_here', 'missed', 'no_market']).nullable(),
});
const liveSchema = z.object({
  sinceMs: z.number(),
  readMs: z.number(),
  n: z.number(),
  theirMoney: Money.nullable(),
  emptySinceMs: z.number().nullable(),
  coins: z.array(z.tuple([z.string(), copiedSchema])).transform((rows) => new Map(rows)),
  prices: z.array(z.tuple([z.string(), Money])).transform((rows) => new Map(rows)),
  known: z.array(z.tuple([z.string(), z.number()])).transform((rows) => new Map(rows)),
  // What an earlier version wrote down doesn't have it.
  gaveUp: z
    .array(z.tuple([z.string(), z.number()]))
    .default([])
    .transform((rows) => new Map(rows)),
  // What an earlier version wrote down has neither of the two. Then all of it is asked for once more.
  moved: z.array(z.object({ atMs: z.number(), amount: Money.nullable() })).default([]),
  movesUntilMs: z.number().default(0),
  unexplained: z
    .array(z.tuple([z.string(), z.number()]))
    .default([])
    .transform((rows) => new Map(rows)),
});
export const readLive = (kept: unknown): Live => liveSchema.parse(kept);

const cut = ({ money, worth }: { readonly money: bigint; readonly worth: bigint }) => ({ money: String(money), worth: String(worth) });
const maybe = (amount: Amount | null): string | null => (amount === null ? null : formatAmount(amount));
export const keptLive = ({ coins, prices, known, gaveUp, moved, unexplained, theirMoney, ...live }: Live) => ({
  ...live,
  theirMoney: maybe(theirMoney),
  coins: [...coins].map(([coin, one]) => [
    coin,
    {
      ...one,
      theirs: formatAmount(one.theirs),
      price: formatAmount(one.price),
      want: maybe(one.want),
      meant: formatAmount(one.meant),
      part: one.part && cut(one.part),
      adds: one.adds && { ...cut(one.adds), atMs: one.adds.atMs },
      grew: one.grew && {
        before: formatAmount(one.grew.before),
        theirMoney: maybe(one.grew.theirMoney),
        came: formatAmount(one.grew.came),
      },
    },
  ]),
  prices: [...prices].map(([coin, price]) => [coin, formatAmount(price)]),
  known: [...known],
  gaveUp: [...gaveUp],
  moved: moved.map(({ atMs, amount }) => ({ atMs, amount: maybe(amount) })),
  unexplained: [...unexplained],
});
