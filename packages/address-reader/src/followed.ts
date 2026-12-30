import type { Json } from '@intafaced/venue-hyperliquid/wire-json';
import { ZERO, div, type Amount } from '@intafaced/ledger-client/money';
import * as read from './answers.js';
import { isMarket, LISTENED_MOST, type AccountNews, type AddressSocket } from './door.js';
import { fillDelta, orderSameMsFills } from './in-order.js';
import { Line } from './line.js';
import type { Slots } from './slots.js';
import {
  AddressReaderError,
  type RealCoin,
  type RealFill,
  type RealLines,
  type RealMarginMove,
  type RealMoney,
  type RealNow,
} from './types.js';

const HEARD = ['about', 'places', 'coins', 'fills', 'slices', 'moves'] as const;
type Part = (typeof HEARD)[number];

/** So many keep a line each. One place stays free, for whoever wants to see an account once. */
const KEPT_MOST = LISTENED_MOST - 1;
/** Once there are more, only so many keep theirs. The others take turns on the rest, so that nobody waits behind the tenth. */
const KEPT_BESIDE = 5;
/** An account that is there tells all of it at once. */
const BEGINS_MS = 8_000;
/** What they hold comes about every five seconds, whether it changed or not. After so long without it the line is dead. */
const SILENT_MS = 12_000;
/** Those without a line of their own are looked at this often. */
const LOOKS_EVERY_MS = 4_000;
/**
 * So far apart on average are two looks at such accounts. External: one internet address may say 2,000 things a minute on its lines, and a look says ten:
 * five times that it begins to listen, and five times that it ends.
 */
const LOOK_COSTS_MS = 400;
/** External: a line that begins tells at least so many of the newest trades. If it tells fewer, the account never had more. */
const TOLD_AT_LEAST = 20;
/** Nobody has asked for so long: nobody follows them any more. */
const FORGOTTEN_MS = 60_000;
const SWEEP_MS = 20_000;
/** So far back a trade is kept. Whoever wants more asks the exchange. */
const KEPT_MS = 15 * 60_000;
/** How often the exchange is asked whether the line told every trade. */
const CHECK_MS = 5 * 60_000;
const CHECK_BACK_MS = 10_000;
/** A trade can come a moment after the position it made. After that the exchange is asked for it. */
const LATE_MS = 2_000;
const MONEY_KEPT_MS = 10 * 60_000;
const [AGAIN_MS, AGAIN_MOST_MS] = [1_000, 30_000];

/** The lines of one list, each once, and from when on none is missing. */
class Told<T extends { readonly atMs: number }> {
  readonly lines = new Map<string, T>();
  /** Null: nothing is known. */
  fromMs: number | null = null;

  constructor(private readonly key: (one: T) => string) {}

  has(one: T): boolean {
    return this.lines.has(this.key(one));
  }
  add(rows: readonly T[]): void {
    for (const one of rows) if (!this.has(one)) this.lines.set(this.key(one), one);
  }
  /** The newest ones, told when a line begins. They close the hole since the last line if they reach back to it. */
  begins(rows: readonly T[]): void {
    const oldest = Math.min(...rows.map(({ atMs }) => atMs));
    const isJoined = this.fromMs !== null && (rows.length < TOLD_AT_LEAST || oldest < this.fromMs || rows.some((one) => this.has(one)));
    if (!isJoined) {
      this.lines.clear();
      // Among those of the oldest moment one may be missing.
      this.fromMs = rows.length === 0 ? 0 : oldest + 1;
    }
    this.add(rows);
  }
  /** All since a moment up to now, as the exchange tells them when it is asked. */
  reaches(fromMs: number, rows: readonly T[]): void {
    this.add(rows);
    this.fromMs = Math.min(this.fromMs ?? fromMs, fromMs);
  }
  forget(beforeMs: number): void {
    if (this.fromMs === null || beforeMs <= this.fromMs) return;
    for (const [key, { atMs }] of this.lines) if (atMs < beforeMs) this.lines.delete(key);
    this.fromMs = beforeMs;
  }
}
const isHere = ({ fromMs }: { readonly fromMs: number | null }, sinceMs: number): boolean => fromMs !== null && fromMs <= sinceMs;
const fillKey = ({ id, side }: RealFill): string => `${id}:${side}`;

interface Trader {
  readonly address: string;
  askedMs: number;
  /** Null: nobody listens to them now. */
  leave: (() => void) | null;
  isKept: boolean;
  begins: Promise<void> | null;
  /** What the line was asked for, and what of that has come since it began. */
  parts: readonly Part[];
  readonly heard: Set<Part>;
  heardMs: number;
  whole: (() => void) | null;
  lost: ((error: AddressReaderError) => void) | null;
  said: RealMoney | null;
  saidMs: number;
  asked: { readonly atMs: number; readonly money: RealMoney } | null;
  places: read.Places | null;
  coins: readonly RealCoin[];
  readonly fills: Told<RealFill>;
  readonly slices: Told<RealFill>;
  readonly moves: Told<RealMarginMove>;
  /** Markets whose position no trade explains. */
  readonly doubts: Set<string>;
  /** Up to then the exchange itself told what was traded. */
  checkedMs: number | null;
  /** When the last routine question was lined up. */
  askedAtMs: number;
  isChecking: boolean;
  /** A position no trade explains came up while the exchange was being asked already: it is asked once more, right after. */
  isAskedAgain: boolean;
}

export interface FollowedOptions {
  readonly connect: (url: string) => AddressSocket;
  readonly clock: () => number;
  readonly slots: Slots;
  readonly money: (address: string) => Promise<RealMoney>;
  /** `isRoutine`: nobody waits for it. */
  readonly fills: (address: string, fromMs: number, isRoutine: boolean) => Promise<RealLines<RealFill> & { readonly truncated: boolean }>;
  readonly moves: (address: string, fromMs: number) => Promise<readonly RealMarginMove[] | null>;
  /** Never whose they are. */
  readonly note?: (what: string) => void;
}

/**
 * Traders who are followed right now. A line to each stays open, so a trade is here a moment after it was made and costs nothing of what the exchange
 * answers in a minute. Beside it the exchange is asked now and then, and at once when what they hold fits no trade: what the line didn't tell comes
 * from there. Both go into the same list, where a trade has the exchange's number and counts once.
 */
export class Followed {
  private readonly line: Line;
  private readonly all = new Map<string, Trader>();
  private sweep: NodeJS.Timeout | null = null;
  private heardMs = 0;
  /** After a connection broke: not before this moment. */
  private againMs = 0;
  private waitMs = AGAIN_MS;
  /** The routine questions, one after the other. All at once they would take the exchange's whole minute, and one that is needed would wait behind them. */
  private routine: Promise<void> = Promise.resolve();

  constructor(private readonly options: FollowedOptions) {
    this.line = new Line(options.connect);
  }

  close(): void {
    if (this.sweep) clearInterval(this.sweep);
    this.sweep = null;
    this.line.close();
    this.all.clear();
  }

  async now(address: string): Promise<RealNow> {
    const one = this.find(address);
    const now = this.options.clock();
    if (one.leave && one.begins === null && now - one.heardMs > SILENT_MS) {
      this.options.note?.('a line said nothing any more');
      // When nobody else hears anything either, it is the connection.
      if (now - this.heardMs > SILENT_MS) this.line.close();
      else this.end(one);
    }
    if (one.begins || (one.leave === null && (one.isKept || now - one.heardMs >= this.looksEvery()))) await this.begin(one);
    const money = one.said ?? (await this.moneyOf(one));
    return this.told(one, money);
  }

  /** Their trades since a moment, the oldest first. `fills` null: more than the exchange tells in one answer. `moves` null: the same. */
  async trades(
    address: string,
    { fromMs, movesFromMs }: { readonly fromMs: number; readonly movesFromMs: number },
  ): Promise<{ readonly fills: readonly RealFill[] | null; readonly moves: readonly RealMarginMove[] | null }> {
    const one = this.find(address);
    const [isWhole, movesAreHere] = await Promise.all([this.reachBack(one, fromMs), this.movesBack(one, movesFromMs)]);
    return {
      fills: isWhole ? this.fillsOf(one).filter(({ atMs }) => atMs >= fromMs) : null,
      moves: movesAreHere ? [...one.moves.lines.values()].filter(({ atMs }) => atMs >= movesFromMs).sort((a, b) => a.atMs - b.atMs) : null,
    };
  }

  private async reachBack(one: Trader, fromMs: number): Promise<boolean> {
    if (isHere(one.fills, fromMs) && isHere(one.slices, fromMs)) return true;
    const { lines, truncated } = await this.options.fills(one.address, fromMs, false);
    if (truncated) return false;
    one.fills.reaches(fromMs, lines);
    one.slices.reaches(fromMs, []);
    return true;
  }
  private async movesBack(one: Trader, fromMs: number): Promise<boolean> {
    if (isHere(one.moves, fromMs)) return true;
    const moves = await this.options.moves(one.address, fromMs);
    if (moves) one.moves.reaches(fromMs, moves);
    return moves !== null;
  }

  private find(address: string): Trader {
    const now = this.options.clock();
    const there = this.all.get(address);
    if (there) {
      there.askedMs = now;
      return there;
    }
    const one: Trader = {
      address,
      askedMs: now,
      leave: null,
      isKept: false,
      begins: null,
      parts: HEARD,
      heard: new Set(),
      heardMs: Number.NEGATIVE_INFINITY,
      whole: null,
      lost: null,
      said: null,
      saidMs: Number.NEGATIVE_INFINITY,
      asked: null,
      places: null,
      coins: [],
      fills: new Told(fillKey),
      slices: new Told(fillKey),
      moves: new Told(({ id }) => id),
      doubts: new Set(),
      checkedMs: null,
      askedAtMs: 0,
      isChecking: false,
      isAskedAgain: false,
    };
    this.all.set(address, one);
    this.share();
    this.sweep ??= setInterval(() => this.forget(), SWEEP_MS).unref();
    return one;
  }

  private get keptMost(): number {
    return this.all.size > KEPT_MOST ? KEPT_BESIDE : KEPT_MOST;
  }
  /** With one too many for a line each, some give theirs up at once. */
  private share(): void {
    for (const one of [...this.all.values()].filter(({ isKept }) => isKept).slice(this.keptMost)) {
      one.isKept = false;
      if (one.begins === null) this.end(one);
    }
  }
  private looksEvery(): number {
    return Math.max(LOOKS_EVERY_MS, (this.all.size - this.keptMost) * LOOK_COSTS_MS);
  }

  private forget(): void {
    const now = this.options.clock();
    for (const one of this.all.values()) {
      if (now - one.askedMs < FORGOTTEN_MS || one.begins) continue;
      this.end(one);
      this.all.delete(one.address);
    }
    if (this.all.size > 0 || !this.sweep) return;
    clearInterval(this.sweep);
    this.sweep = null;
  }

  private begin(one: Trader): Promise<void> {
    one.begins ??= this.listen(one).finally(() => (one.begins = null));
    return one.begins;
  }

  private async listen(one: Trader): Promise<void> {
    if (this.options.clock() < this.againMs) throw new AddressReaderError('down', 'the connection to the exchange ended');
    const { slots } = this.options;
    const kept = [...this.all.values()].filter((other) => other !== one && other.isKept).length;
    one.isKept = kept < this.keptMost && (one.isKept || slots.isFree(one.address));
    const leave = await slots.take(one.address, BEGINS_MS);
    one.leave = leave;
    one.heard.clear();
    // How somebody keeps their money hardly ever changes. A short look asks for it now and then.
    const isKnown = !one.isKept && one.places !== null && this.options.clock() - one.saidMs < MONEY_KEPT_MS;
    one.parts = isKnown ? HEARD.filter((of) => of !== 'about') : HEARD;
    let late: NodeJS.Timeout | undefined;
    const whole = new Promise<void>((done, refuse) => {
      one.whole = done;
      one.lost = refuse;
      late = setTimeout(() => refuse(new AddressReaderError('down', 'the exchange said nothing about the account')), BEGINS_MS);
    });
    whole.catch(() => undefined);
    try {
      await this.line.join(one.address, { hear: (news) => this.hear(one, news), gone: () => this.gone(one) });
      for (const of of one.parts) this.line.say('subscribe', { of, address: one.address });
      await whole;
      this.waitMs = AGAIN_MS;
      if (!one.isKept) this.end(one);
    } catch (error) {
      this.end(one);
      throw error;
    } finally {
      clearTimeout(late);
      one.whole = null;
      one.lost = null;
    }
  }

  private end(one: Trader): void {
    if (one.leave === null) return;
    for (const of of one.parts) this.line.say('unsubscribe', { of, address: one.address });
    this.line.leave(one.address);
    one.leave();
    one.leave = null;
  }

  /** The connection ended. Whoever asks next opens a new one, and what is known of them stays. */
  private gone(one: Trader): void {
    const now = this.options.clock();
    if (now >= this.againMs) {
      this.againMs = now + this.waitMs;
      this.waitMs = Math.min(AGAIN_MOST_MS, this.waitMs * 2);
      this.options.note?.('the connection to the exchange ended');
    }
    one.leave?.();
    one.leave = null;
    one.lost?.(new AddressReaderError('down', 'the connection to the exchange ended'));
  }

  private hear(one: Trader, { of, data }: AccountNews): void {
    this.heardMs = this.options.clock();
    try {
      this.take(one, of, data);
    } catch {
      one.lost?.(new AddressReaderError('unreadable', 'an account came in a shape nobody understands'));
      this.end(one);
      return;
    }
    const part = HEARD.find((name) => name === of);
    if (part) one.heard.add(part);
    if (one.heard.size === one.parts.length) one.whole?.();
  }

  private take(one: Trader, of: AccountNews['of'], data: Json): void {
    const { address } = one;
    if (of === 'about') [one.said, one.saidMs] = [read.moneySaid(data), this.options.clock()];
    else if (of === 'places') this.takePlaces(one, read.placesOf(data));
    else if (of === 'coins') one.coins = read.coinsOf(data);
    else if (of === 'moves') takeLines(one.moves, linesOf(data, 'nonFundingLedgerUpdates'), (rows) => read.marginMovesOf(rows, address));
    else if (of === 'fills' || of === 'slices') {
      takeLines(one[of], linesOf(data, of === 'fills' ? 'fills' : 'twapSliceFills'), (rows) => read.fillsOf(rows, address));
      for (const coin of one.doubts) if (sizeOf(one.places, coin) === this.held(one).get(coin)?.size) one.doubts.delete(coin);
    }
  }

  private takePlaces(one: Trader, places: read.Places): void {
    const { clock, note } = this.options;
    one.heardMs = clock();
    // The exchange answers from more than one machine, and the one behind a new line can be a moment older.
    if (one.places && places.atMs < one.places.atMs) return;
    const before = one.places && this.held(one);
    one.places = places;
    for (const told of [one.fills, one.slices]) told.forget(places.atMs - KEPT_MS);
    if (one.checkedMs === null) one.checkedMs = one.askedAtMs = places.atMs;
    if (before) {
      const now = this.held(one);
      const isNew = one.doubts.size === 0;
      for (const coin of new Set([...before.keys(), ...now.keys()]))
        if ((before.get(coin)?.size ?? ZERO) !== (now.get(coin)?.size ?? ZERO)) one.doubts.add(coin);
      if (isNew && one.doubts.size > 0)
        setTimeout(() => {
          if (one.doubts.size === 0 || !this.all.has(one.address)) return;
          one.doubts.clear();
          note?.('a position changed without a trade');
          void this.check(one, false);
        }, LATE_MS).unref();
    }
    if (places.atMs - one.askedAtMs >= CHECK_MS) {
      one.askedAtMs = places.atMs;
      this.routine = this.routine.then(() => (this.all.has(one.address) ? this.check(one, true) : undefined));
    }
  }

  /** Asks the exchange for what was traded since the last time. What the line didn't tell is added. */
  private async check(one: Trader, isRoutine: boolean): Promise<void> {
    if (one.checkedMs === null || one.places === null) return;
    if (one.isChecking) {
      one.isAskedAgain ||= !isRoutine;
      return;
    }
    const [fromMs, untilMs] = [one.checkedMs - CHECK_BACK_MS, one.places.atMs];
    one.isChecking = true;
    try {
      const { lines, truncated } = await this.options.fills(one.address, fromMs, isRoutine);
      if (!truncated) {
        const missing = lines.filter((line) => !one.fills.has(line) && !one.slices.has(line) && line.atMs <= untilMs);
        one.fills.add(lines);
        one.checkedMs = untilMs;
        this.options.note?.(`asked for ${lines.length} trades, ${missing.length} of them had not come`);
      }
    } catch {
      // The next one asks from the same moment on.
    } finally {
      one.isChecking = false;
    }
    if (!one.isAskedAgain) return;
    one.isAskedAgain = false;
    await this.check(one, false);
  }

  private fillsOf({ fills, slices }: Trader): readonly RealFill[] {
    return orderSameMsFills([...new Map([...slices.lines, ...fills.lines]).values()]);
  }

  /** What the exchange said last, and every trade after that. Each says what they held before it. */
  private held(one: Trader): ReadonlyMap<string, { readonly size: Amount; readonly price: Amount; readonly atMs: number }> {
    const { atMs, lists } = one.places ?? { atMs: 0, lists: [] };
    const held = new Map(
      lists.flatMap(({ positions }) =>
        positions.map(({ coin, size, value }) => [coin, { size, price: div(value, size, 'half-up'), atMs }] as const),
      ),
    );
    for (const fill of this.fillsOf(one)) {
      const { coin, before, price } = fill;
      if (!isMarket(coin) || fill.atMs < atMs) continue;
      // In the same moment it can be in what they hold already.
      if (fill.atMs === atMs && (held.get(coin)?.size ?? ZERO) !== before) continue;
      held.set(coin, { size: before + fillDelta(fill), price, atMs: fill.atMs });
    }
    return held;
  }

  private told(one: Trader, money: RealMoney): RealNow {
    if (one.places === null) throw new AddressReaderError('down', 'the exchange said nothing about the account');
    const held = [...this.held(one)];
    return {
      atMs: Math.max(one.places.atMs, ...held.map(([, { atMs }]) => atMs)),
      money,
      worth: one.places.lists.reduce((all, { worth }) => all + worth, ZERO),
      open: held.flatMap(([coin, { size, price }]) => (size === ZERO ? [] : [{ coin, size, price }])),
      coins: one.coins,
    };
  }

  /** The line of most accounts doesn't say it. */
  private async moneyOf(one: Trader): Promise<RealMoney> {
    const now = this.options.clock();
    if (one.asked && now - one.asked.atMs < MONEY_KEPT_MS) return one.asked.money;
    const money = await this.options.money(one.address);
    one.asked = { atMs: now, money };
    return money;
  }
}

const sizeOf = (places: read.Places | null, coin: string): Amount =>
  places?.lists.flatMap(({ positions }) => positions).find((one) => one.coin === coin)?.size ?? ZERO;

/** Lines the exchange told: all it still knows when a line begins, and the new ones after that. */
function linesOf(data: Json, name: string): { readonly rows: Json; readonly isBeginning: boolean } {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new Error('venue answer: no lines');
  return { rows: data[name] ?? null, isBeginning: data.isSnapshot === true };
}
function takeLines<T extends { readonly atMs: number }>(
  told: Told<T>,
  { rows, isBeginning }: { readonly rows: Json; readonly isBeginning: boolean },
  how: (rows: Json) => T[],
): void {
  if (isBeginning) told.begins(how(rows));
  else told.add(how(rows));
}
