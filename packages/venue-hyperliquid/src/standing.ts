import type { Json } from './core.js';
import { isObj } from './account-feed.js';
import type { TradesStreamWatcher } from './market-stream.js';

/**
 * How long a kept answer about an account stays true. Hyperliquid's public `trades` stream names both people of every trade and costs no request
 * weight. So while it is followed in every market where somebody has a position or an order, names them nowhere, and we sent nothing for them,
 * what they have is what it was, and the same answer is given again instead of being asked for.
 *
 * Two readings of their positions and money that say the same prove it too, for the time between them: every trade changes one or the other, by
 * its fee if by nothing else. Such a reading weighs 2, a list of orders or trades 20 and more.
 *
 * No trade tells of an order that is placed or taken back on Hyperliquid's own page. So a list of orders is never said to be newer than when it was
 * read, only a page gets one again, and not for long. Everybody else, whoever watches over a stop above all, has it read.
 *
 * What else no trade tells of (money that came in) is found by reading again every so often: soon while the minute has room, later when it has
 * not. A read that finds something else makes every other answer about that account old at once.
 */

/** What the live connection has to offer for this. */
export interface FollowedTrades {
  watchTrades(coin: string, watcher: TradesStreamWatcher): () => void;
  /** When the open connection last said anything at all. Null while there is none. */
  heardAt(): number | null;
}

/** Longer silence than this proves nothing any more. */
const SILENT_MS = 10_000;
/** A server of the exchange can be a little behind: an answer asked for so soon after a change may still be the one from before it. */
const SETTLE_MS = 2_500;
/** A trade so soon after an order of ours is that order's. */
const OURS_MS = 10_000;
/** A market that nobody needs is followed a little longer, because whoever closes often comes back. */
const LEFT_MS = 120_000;
/** Money and positions, which weigh 2: read again this often while there is room, and when there is hardly any. */
const LIGHT_AGAIN_MS = [15_000, 150_000] as const;
/** Orders that wait, for a page. */
const ORDERS_AGAIN_MS = [60_000, 300_000] as const;
/** Orders that are over, for a page. */
const ENDED_AGAIN_MS = [60_000, 1_200_000] as const;
/** What somebody did. Every change of it is also one of their money, their orders or a trade, which are looked at sooner. */
const PAST_AGAIN_MS = [600_000, 10_800_000] as const;
/** Money that came or went in the same seconds as a trade can't be told from that trade, so then the list of payments is read this often. */
const PAYMENTS_MS = 600_000;
/** From this share of the minute on it gets later, and at the other it is as late as it gets. */
const ROOM = [0.3, 0.8] as const;

/** External: funding is paid at the full hour. So long after it, it is in every answer. */
const PAID_MS = 10_000;
/** Once more after this, should the exchange have been behind. */
const SURELY_PAID_MS = 60_000;
const HOUR_MS = 3_600_000;
const hourOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;

/** Positions and money. */
export const MONEY_READS: ReadonlySet<string> = new Set(['clearinghouseState', 'spotClearinghouseState']);
const ORDERS = 'frontendOpenOrders';
/** What somebody ordered. It changes without any trade, and then nothing but a reading or a push tells of it. */
export const ORDER_LISTS: ReadonlySet<string> = new Set([ORDERS, 'openOrders', 'historicalOrders', 'twapHistory']);
/** Soon while the minute has room, and late when it has hardly any. `spent` goes from 0 to 1. */
export const laterWhenFull = (spent: number, [soonMs, lateMs]: readonly [number, number]): number =>
  soonMs + (lateMs - soonMs) * Math.min(1, Math.max(0, (spent - ROOM[0]) / (ROOM[1] - ROOM[0])));

/** Everybody who holds something is read at the full hour. So that they don't all come due together again, each address has its own share. */
const spreadOf = (user: string): number => 0.7 + (0.3 * (Number.parseInt(user.slice(-2), 16) || 0)) / 255;

/** Funding is paid at the full hour and at no other time. */
const FUNDING = 'userFunding';
/** Orders over time and their pieces. Somebody who never had one gets none by trading or by any other order. */
export const OVER_TIME_READS: ReadonlySet<string> = new Set(['userTwapSliceFillsByTime', 'twapHistory']);
/** Money in and out. No trade is in it, and every change of it changes their money too. */
const PAYMENTS = 'userNonFundingLedgerUpdates';
const STATE = 'clearinghouseState';
/** What an order that trades nothing leaves as it was, and the list of what waits, which then is known too. */
export const CARRIED_READS: ReadonlySet<string> = new Set([ORDERS, 'userFillsByTime', PAYMENTS, ...OVER_TIME_READS]);
/** Answers that only a trade, an order or money that moves can change. */
const STANDS = new Set([
  ...MONEY_READS,
  ORDERS,
  'openOrders',
  'historicalOrders',
  'userFillsByTime',
  PAYMENTS,
  FUNDING,
  ...OVER_TIME_READS,
]);

interface Answer {
  readonly type: string;
  readonly askedMs: number;
  /** Something that happened up to this moment is in it. An answer that was asked for can come from a server that is behind. */
  readonly knowsMs: number;
  readonly isNone: boolean;
  /** Not read since an order of ours, but worked out from what the exchange said about that order. */
  readonly isCarried?: boolean;
}
/** One list of markets of an account: the main one or a perp DEX. */
interface Known {
  /** What the answer says that only an event changes, so that two can be compared. */
  readonly figures: string;
  readonly coins: readonly string[];
  /** The positions alone, or null where there are none. */
  readonly held: string | null;
  readonly askedMs: number;
  readonly knowsMs: number;
  /** When the first of the readings was asked for that all said the same, up to this one. */
  readonly sameSinceMs: number;
}
interface Person {
  readonly answers: Map<string, Answer>;
  readonly known: Map<string, Known>;
  /** Answers asked for before this say nothing about now. */
  movedMs: number;
  /** The same for orders over time: such an order of ours, or a trade that no order of ours explains. */
  overTimeMs: number;
  /** The same for money in and out: something of ours that is no order, or money that is another though nothing traded. */
  paidMs: number;
  /** When we last sent something for them. */
  sentMs: number;
  /** When we last heard of a trade of theirs. */
  heardMs: number;
  usedMs: number;
}
interface Followed {
  sinceMs: number | null;
  neededMs: number;
  stop: () => void;
}

export class StandingAnswers {
  private readonly people = new Map<string, Person>();
  private readonly coins = new Map<string, Followed>();

  constructor(
    private readonly of: {
      readonly trades: FollowedTrades;
      readonly clock: () => Date;
      /** Every list of markets an account can hold something in: '' is the main one. */
      readonly lists: readonly string[];
      /** How much of the minute is spent, from 0 to 1. */
      readonly spent: () => number;
    },
  ) {}

  /** What came back for a read that was sent at `askedMs`. */
  learn(read: {
    readonly key: string;
    readonly user: string;
    readonly type: string;
    readonly text: string;
    readonly askedMs: number;
    /** It came by itself, over the connection that tells of every change in the order they happened. */
    readonly isPushed?: boolean;
  }): void {
    const { key, user, type, text, askedMs, isPushed = false } = read;
    if (!STANDS.has(type)) return;
    const person = this.person(user);
    const last = person.answers.get(key);
    if (last !== undefined && last.askedMs > askedMs) return;
    const said = type === ORDERS || MONEY_READS.has(type) ? saidBy(type, text) : undefined;
    const at = `${type}:${listOf(key)}`;
    const before = person.known.get(at);
    // The list that was worked out from an order of ours, now read: the exchange said the same twice.
    const isConfirmed = last?.isCarried === true && type === ORDERS && before !== undefined && before.figures === said?.figures;
    const knowsMs = Math.max(isPushed ? askedMs + SETTLE_MS : askedMs, isConfirmed ? last.knowsMs : 0);
    person.answers.set(key, { type, askedMs, knowsMs, isNone: text === '[]' });
    if (said === undefined) return;
    if (said === null) return void person.known.delete(at);
    const counts = before !== undefined && before.knowsMs >= person.movedMs;
    const isSame = counts && before.figures === said.figures;
    // Funding changes the cash and nothing else, so over a full hour another sum proves nothing, one way or the other.
    const isPaid =
      counts && !isSame && said.held !== null && before.held === said.held && hourOf(before.askedMs - PAID_MS) < hourOf(askedMs);
    person.known.set(at, { ...said, askedMs, knowsMs, sameSinceMs: isSame ? before.sameSinceMs : askedMs });
    for (const coin of said.coins) this.follow(coin);
    if (counts && !isSame && !isPaid) person.movedMs = person.paidMs = askedMs;
  }

  /**
   * This answer, which stood at `fromMs`, outlived an order of ours since then, because that one traded nothing. `text` is what it says now. False
   * if a trade was heard of meanwhile: then it has to be read.
   */
  carry(answer: { readonly key: string; readonly user: string; readonly text: string; readonly fromMs: number }): boolean {
    const { key, user, text, fromMs } = answer;
    const person = this.people.get(user);
    const last = person?.answers.get(key);
    if (person === undefined || last === undefined || person.heardMs >= fromMs) return false;
    const knowsMs = Math.max(person.movedMs, this.now());
    if (last.type === ORDERS) {
      const said = saidBy(ORDERS, text);
      if (said === null) return false;
      person.known.set(`${ORDERS}:${listOf(key)}`, { ...said, askedMs: this.now(), knowsMs, sameSinceMs: this.now() });
      for (const coin of said.coins) this.follow(coin);
    }
    const money = MONEY_READS.has(last.type) ? person.known.get(`${last.type}:${listOf(key)}`) : undefined;
    if (money !== undefined) person.known.set(`${last.type}:${listOf(key)}`, { ...money, knowsMs });
    person.answers.set(key, { ...last, knowsMs, isNone: text === '[]', isCarried: true });
    return true;
  }

  /** Something of ours goes out now. Its trade is often heard of before its answer. */
  goesOut(user: string): void {
    const person = this.people.get(user);
    if (person !== undefined) person.sentMs = this.now();
  }

  /** From when on a reading of this account has everything in it that we know happened. */
  settlesMs(user: string): number {
    return this.people.get(user)?.movedMs ?? 0;
  }

  sentMs(user: string): number | undefined {
    return this.people.get(user)?.sentMs;
  }

  /** We sent something for this account: what was asked for before it, or right after it, no longer stands. */
  sent(user: string, { isOverTime, isOrder }: { readonly isOverTime: boolean; readonly isOrder: boolean }): void {
    const person = this.people.get(user);
    if (person === undefined) return;
    person.sentMs = this.now();
    this.moved(person, person.sentMs, isOverTime);
    if (!isOrder) person.paidMs = person.movedMs;
  }

  private moved(person: Person, atMs: number, isOverTime: boolean): void {
    person.movedMs = Math.max(person.movedMs, atMs + SETTLE_MS);
    if (isOverTime) person.overTimeMs = Math.max(person.overTimeMs, atMs + SETTLE_MS);
  }

  private traded(user: string, atMs: number): void {
    const person = this.people.get(user);
    if (person === undefined) return;
    person.heardMs = this.now();
    this.moved(person, atMs, atMs - person.sentMs >= OURS_MS);
    // It may be from just before an order of ours, so what was worked out from that order doesn't know of it.
    person.movedMs = Math.max(
      person.movedMs,
      1 + Math.max(0, ...[...person.answers.values()].map((one) => (one.isCarried ? one.knowsMs : 0))),
    );
  }

  /**
   * Until when this kept answer is known to be true: of orders, when they were read. Null where it has to be asked for again. What a position is
   * worth moves with every price: of an account that holds something, only what it holds is true that long, and `reprice.ts` works out the rest.
   */
  trueUntil(key: string, user: string, { isAsked = true }: { readonly isAsked?: boolean } = {}): number | null {
    const person = this.people.get(user);
    const answer = person?.answers.get(key);
    if (person === undefined || answer === undefined) return null;
    const now = this.now();
    if (isAsked) person.usedMs = now;
    if (answer.type === FUNDING) {
      const sincePaidMs = answer.askedMs - hourOf(now);
      return sincePaidMs >= SURELY_PAID_MS || (sincePaidMs >= PAID_MS && now - answer.askedMs < SURELY_PAID_MS) ? now : null;
    }
    if (now - answer.askedMs >= this.againMs(answer.type, user)) return null;
    if (answer.isNone && OVER_TIME_READS.has(answer.type)) {
      if (answer.knowsMs < person.overTimeMs) return null;
      return ORDER_LISTS.has(answer.type) ? answer.askedMs : now;
    }
    if (answer.type === PAYMENTS) {
      if (answer.knowsMs < person.paidMs || (answer.knowsMs < person.movedMs && now - answer.askedMs >= PAYMENTS_MS)) return null;
      return Math.max(answer.askedMs, person.known.get(`${STATE}:`)?.askedMs ?? 0);
    }
    if (answer.knowsMs < person.movedMs) return null;
    let untilMs = now;
    for (const list of this.of.lists) {
      const [state, orders] = [person.known.get(`${STATE}:${list}`), person.known.get(`${ORDERS}:${list}`)];
      if (state === undefined || orders === undefined || Math.min(state.knowsMs, orders.knowsMs) < person.movedMs) return null;
      // Somebody who holds something pays or gets funding at every full hour. Until that is in every answer, what stood at the hour is said of then.
      if (MONEY_READS.has(answer.type) && state.coins.length > 0 && answer.askedMs < hourOf(now) + PAID_MS) {
        if (now >= hourOf(now) + PAID_MS) return null;
        untilMs = Math.min(untilMs, Math.max(hourOf(now), answer.askedMs));
      }
      const provenMs = state.sameSinceMs <= answer.askedMs ? Math.max(answer.askedMs, state.askedMs) : answer.askedMs;
      for (const coin of new Set([...state.coins, ...orders.coins])) {
        const { sinceMs } = this.follow(coin);
        const heardMs = this.of.trades.heardAt();
        if (sinceMs === null || sinceMs > provenMs || heardMs === null || now - heardMs >= SILENT_MS) return null;
        untilMs = Math.min(untilMs, heardMs);
      }
    }
    return ORDER_LISTS.has(answer.type) ? answer.askedMs : Math.max(untilMs, answer.askedMs);
  }

  /** What was ever read of their positions and the orders that wait. With both, a quiet market keeps their money true. */
  hasAll(user: string): 'all' | 'outdated orders' | null {
    const person = this.people.get(user);
    const orders = person?.known.get(`${ORDERS}:`);
    if (person === undefined || orders === undefined || !person.known.has(`${STATE}:`)) return null;
    return orders.knowsMs < person.movedMs ? 'outdated orders' : 'all';
  }

  /** Whether their last reading showed no position and no order that waits, in any list of markets. */
  hasNothing(user: string): boolean {
    const known = this.people.get(user)?.known;
    return known !== undefined && this.hasAll(user) === 'all' && [...known.values()].every(({ coins }) => coins.length === 0);
  }

  /** What it weighs to read the money of everybody whose page is open and who holds something: both halves of it, 2 each. */
  paidAtTheHour(): number {
    const fromMs = this.now() - LEFT_MS;
    return (
      4 * [...this.people.values()].filter(({ usedMs, known }) => usedMs > fromMs && (known.get(`${STATE}:`)?.coins.length ?? 0) > 0).length
    );
  }

  /** When something was last heard of this account that no order of ours explains. */
  elsewhereMs(user: string): number {
    const person = this.people.get(user);
    return person === undefined ? 0 : Math.max(person.overTimeMs, person.paidMs);
  }

  /** People who left and markets that nobody needs. */
  tidy(): void {
    const now = this.now();
    for (const [user, person] of this.people) if (now - person.usedMs >= LEFT_MS) this.people.delete(user);
    for (const person of this.people.values())
      for (const { coins } of person.known.values())
        for (const coin of coins) {
          const followed = this.coins.get(coin);
          if (followed !== undefined) followed.neededMs = now;
        }
    for (const [coin, followed] of this.coins)
      if (now - followed.neededMs >= LEFT_MS) {
        this.coins.delete(coin);
        followed.stop();
      }
  }

  private now(): number {
    return this.of.clock().getTime();
  }

  private person(user: string): Person {
    const known = this.people.get(user);
    if (known !== undefined) return known;
    this.tidy();
    const person: Person = {
      answers: new Map(),
      known: new Map(),
      movedMs: 0,
      overTimeMs: 0,
      paidMs: 0,
      sentMs: 0,
      heardMs: Number.NEGATIVE_INFINITY,
      usedMs: this.now(),
    };
    this.people.set(user, person);
    return person;
  }

  private againMs(type: string, user: string): number {
    return laterWhenFull(
      this.of.spent(),
      MONEY_READS.has(type)
        ? [LIGHT_AGAIN_MS[0], LIGHT_AGAIN_MS[1] * spreadOf(user)]
        : type === ORDERS || type === 'openOrders'
          ? ORDERS_AGAIN_MS
          : type === 'historicalOrders'
            ? ENDED_AGAIN_MS
            : PAST_AGAIN_MS,
    );
  }

  private follow(coin: string): Followed {
    const existing = this.coins.get(coin);
    if (existing !== undefined) {
      existing.neededMs = this.now();
      return existing;
    }
    const followed: Followed = { sinceMs: null, neededMs: this.now(), stop: () => {} };
    this.coins.set(coin, followed);
    followed.stop = this.of.trades.watchTrades(coin, {
      onTrades: (trades) => {
        followed.sinceMs ??= this.now();
        for (const { users, time } of trades)
          if (Array.isArray(users) && typeof time === 'number')
            for (const user of users) if (typeof user === 'string') this.traded(user.toLowerCase(), time);
      },
      // It says so again, with `onTrades`, as soon as it follows once more.
      onRefusal: () => (followed.sinceMs = null),
    });
    return followed;
  }
}

/** The perp DEX whose list this read asks for: '' is the main one. */
export const listOf = (key: string): string => {
  const body: unknown = JSON.parse(key);
  return isObj(body) && typeof body.dex === 'string' ? body.dex : '';
};

/** What one answer says that no price changes. Null: it can't be told. */
function saidBy(type: string, text: string): Pick<Known, 'figures' | 'coins' | 'held'> | null {
  const said: unknown = JSON.parse(text);
  if (type === ORDERS) {
    if (!Array.isArray(said)) return null;
    const rows = said.filter(isObj);
    const coins = [...new Set(rows.flatMap(({ coin }) => (typeof coin === 'string' ? [coin] : [])))];
    return { figures: JSON.stringify(rows.map(({ oid, sz }) => `${String(oid)} ${String(sz)}`).sort()), coins, held: null };
  }
  if (!isObj(said)) return null;
  if (type !== STATE) return { figures: JSON.stringify(said.balances ?? null), coins: [], held: null };
  const open = arrayOf(said.assetPositions).map((one) => (isObj(one) && isObj(one.position) ? one.position : {}));
  const coins = open.flatMap(({ coin }) => (typeof coin === 'string' ? [coin] : []));
  // What the account would hold in cash with everything closed at the mark: only trades, funding and money in or out change it.
  const cash = isObj(said.marginSummary) ? said.marginSummary.totalRawUsd : undefined;
  if (coins.length !== open.length || typeof cash !== 'string') return null;
  const held = JSON.stringify(open.map(({ coin, szi, leverage }) => [coin, szi, isObj(leverage) ? [leverage.type, leverage.value] : null]));
  // With no position it moves with no price, and an order that opens something takes from it.
  const free = open.length === 0 && typeof said.withdrawable === 'string' ? ` ${said.withdrawable}` : '';
  return { figures: `${held} ${cash}${free}`, coins, held: open.length === 0 ? null : held };
}
const arrayOf = (value: Json | undefined): readonly Json[] => (Array.isArray(value) ? value : []);
