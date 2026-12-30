import type { FollowAnswer, Terms } from '@intafaced/follow-contract';
import { answer, DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import type { Amount } from '@intafaced/ledger-client/money';
import { answerOf, cannotAnswer, soFarOf, sumTerms } from './answer.js';
import { SourceError, type AccountReading, type BarReading, type MarketReading, type Source } from './source.js';
import { gapsIn, TRADES_READ, type Kept, type Store, type Waiting } from './store.js';
import { BAR_MS, BARS_KEPT, MARKETS_MOST, barsFor, coinsOf, tapeOf, type BarName, type WantedBars } from './tape.js';

/** Another question about the same trader is worked out from the same reading for so long. */
export const FRESH_MS = 6 * HOUR_MS;
export const DELAYS_MS = [0, 5_000, 30_000, 300_000];
const TRIES = 5;
const AGAIN_MS = 15_000;
/** What holding cost is read in pieces of so long, and between two of them somebody sees that it goes on. */
const PIECE_MS = 10 * DAY_MS;
/** So many hourly payments are read for one trader. More of them are a machine's, and would keep everybody behind it waiting. */
const HOURS_MOST = 6_000;
/** The exchange's books are opened for so many markets at once. */
const BOOKS_AT_ONCE = 10;

export interface LooksOptions {
  readonly store: Store;
  readonly source: Source;
  readonly appFeeBps: Amount;
  /** What went wrong, without a word about whose past it was. */
  readonly warn: (what: string) => void;
  readonly clock?: () => number;
}

const pause = (): Promise<void> => new Promise((go) => setImmediate(go));

/** What the exchange tells of a trader at once: all but what holding cost them. */
interface First {
  readonly now: number;
  readonly fromMs: number;
  readonly untilMs: number;
  readonly reading: AccountReading;
}
/** Kept in memory from the first part to the rest. One that fell out is read again. */
const FIRSTS_MOST = 20;

/** A quick look that needs something nobody has read yet. */
class NeedsReading extends Error {}

/**
 * Works through the looks that wait, in two lines: one for traders that have to be read, which takes minutes, and one for another question about a
 * trader who has been read already. Each goes one after the other. Ahead of the slow one goes somebody who fetches only what is told at once, so
 * that nobody in it waits minutes for the first certain word. A stop in the middle loses nothing: the next start goes on with the same one.
 */
export class Looks {
  private readonly stopped = new AbortController();
  private readonly running = new Map<Line, Promise<void>>();
  /** Lines that somebody joined while they were being worked through. */
  private readonly joined = new Set<Line>();
  private readonly firsts = new Map<string, Promise<First>>();
  /** The fee and the gap of a market hold for as long as a reading does, so another question waits for nobody. */
  private readonly known = new Map<string, { readonly atMs: number; readonly market: MarketReading }>();
  private again: NodeJS.Timeout | null = null;

  constructor(private readonly options: LooksOptions) {}

  /** Somebody asked for one, or the service has just started. */
  wake(): void {
    for (const line of ['quick', 'slow', 'ahead'] as const) {
      if (this.stopped.signal.aborted) return;
      if (this.running.has(line)) {
        this.joined.add(line);
        continue;
      }
      const work = (line === 'ahead' ? this.ahead() : this.work(line === 'quick'))
        .catch((error: unknown) => {
          this.joined.delete(line);
          this.later(error);
        })
        .finally(() => {
          this.running.delete(line);
          // Whoever came after the last look was taken and before the line was closed is served as well.
          if (this.joined.delete(line)) this.wake();
        });
      this.running.set(line, work);
    }
  }

  freshSince(): Date {
    return new Date((this.options.clock ?? Date.now)() - FRESH_MS);
  }

  async stop(): Promise<void> {
    this.stopped.abort();
    if (this.again) clearTimeout(this.again);
    await Promise.all(this.running.values());
  }

  private later(error: unknown): void {
    if (this.stopped.signal.aborted) return;
    this.options.warn(error instanceof SourceError ? error.message : `a look could not be worked out: ${nameOf(error)}`);
    if (this.again) clearTimeout(this.again);
    this.again = setTimeout(() => this.wake(), AGAIN_MS);
    this.again.unref();
  }

  private async work(quick: boolean): Promise<void> {
    const { store } = this.options;
    for (let look = await store.next(quick); look && !this.stopped.signal.aborted; look = await store.next(quick)) {
      if (look.tries >= TRIES) {
        this.firsts.delete(look.id);
        await store.fail(look.id, 'Their past could not be read just now. Try again in some minutes.');
        continue;
      }
      try {
        await this.one(look);
      } catch (error) {
        if (this.stopped.signal.aborted) return;
        if (error instanceof NeedsReading) {
          await store.needsReading(look.id);
          this.wake();
          continue;
        }
        await store.tried(look.id);
        throw error;
      }
    }
  }

  private async ahead(): Promise<void> {
    const { store, appFeeBps } = this.options;
    for (
      let look = await store.untold(this.freshSince());
      look && !this.stopped.signal.aborted;
      look = await store.untold(this.freshSince())
    ) {
      const { now, untilMs, reading } = await this.first(look);
      if (isTold(reading)) continue;
      const cannot = cannotOf(reading);
      await this.done(look, {
        answer: cannotAnswer(cannot, look.terms, sumTerms(look.terms, { untilMs, appFeeBps })),
        readAt: new Date(now),
      });
    }
  }

  /** Asked for once, whoever comes for it first. What is certain by it is told right away. */
  private first(look: Waiting): Promise<First> {
    const before = this.firsts.get(look.id);
    if (before) return before;
    const { store, source, appFeeBps, clock = Date.now } = this.options;
    const read = (async (): Promise<First> => {
      const now = clock();
      const untilMs = Math.floor(now / HOUR_MS) * HOUR_MS;
      const fromMs = untilMs - daysRead(look.terms) * DAY_MS;
      const reading = await source.account({ address: look.address, startMs: fromMs, endMs: untilMs }, this.stopped.signal);
      if (isTold(reading)) await store.soFar(look.id, soFarOf(reading, sumTerms(look.terms, { untilMs, appFeeBps })));
      return { now, fromMs, untilMs, reading };
    })();
    this.firsts.set(look.id, read);
    for (const id of this.firsts.keys()) if (this.firsts.size > FIRSTS_MOST) this.firsts.delete(id);
    read.catch(() => this.firsts.delete(look.id));
    return read;
  }

  private async one(look: Waiting): Promise<void> {
    const { store, appFeeBps } = this.options;
    const kept = await this.reading(look);
    if (kept === null) return;
    const { reading, untilMs, readAt } = kept;
    const terms = sumTerms(look.terms, { untilMs, appFeeBps });
    if (!isTold(reading)) return this.done(look, { answer: cannotAnswer(cannotOf(reading), look.terms, terms), readAt });
    // This much is certain. Where nobody can say more, it is all there is.
    await store.soFar(look.id, soFarOf(reading, terms));
    const coins = coinsOf(reading, terms);
    const markets = coins.length === 0 ? [] : await this.markets(coins);
    const followed = coins.filter((coin) => markets.some((one) => one.coin === coin && one.exchangeFeeBps !== null));
    if (followed.length > MARKETS_MOST) return this.done(look, { answer: cannotAnswer('too_many_markets', look.terms, terms), readAt });
    const wanted = barsFor(reading, followed, terms);
    const bars = new Map<string, Map<BarName, readonly BarReading[]>>();
    for (const [at, one] of wanted.entries()) {
      // Somebody who deletes a look meanwhile doesn't wait for anything any more, and those behind it do.
      if (!(await store.isWanted(look.id))) return;
      const lengths = bars.get(one.coin) ?? new Map<BarName, readonly BarReading[]>();
      bars.set(one.coin, lengths.set(one.bar, await this.bars(one, look.quick)));
      await store.progress(look.id, 40 + Math.floor((55 * (at + 1)) / wanted.length));
    }
    const bitcoin = await this.bars({ coin: 'BTC', bar: '1h', fromMs: terms.fromMs - 3 * HOUR_MS, untilMs: terms.untilMs }, look.quick);
    const { tape, gapsUnknown } = tapeOf(reading, markets, bars);
    const got = await answer(tape, terms, { delaysMs: DELAYS_MS, pause });
    await this.done(look, { answer: answerOf(got, { tape, terms: look.terms, sum: terms, gapsUnknown, bitcoin }), readAt });
  }

  /** Another question about the same trader that waited goes on at once. */
  private async done(look: Waiting, end: { readonly answer: FollowAnswer; readonly readAt: Date }): Promise<void> {
    await this.options.store.finish(look.id, end);
    this.wake();
  }

  private async markets(coins: readonly string[]): Promise<readonly MarketReading[]> {
    const { source, clock = Date.now } = this.options;
    const atMs = clock();
    const fresh = (coin: string) => {
      const known = this.known.get(coin);
      return known && atMs - known.atMs < FRESH_MS ? known.market : null;
    };
    const missing = coins.filter((coin) => fresh(coin) === null);
    const read: MarketReading[] = [];
    for (let at = 0; at < missing.length; at += BOOKS_AT_ONCE)
      read.push(...(await source.markets(missing.slice(at, at + BOOKS_AT_ONCE), this.stopped.signal)));
    // One without a live book just now is asked for again the next time.
    for (const market of read) if (market.gapBps !== null || market.exchangeFeeBps === null) this.known.set(market.coin, { atMs, market });
    return coins.flatMap((coin) => fresh(coin) ?? read.find((one) => one.coin === coin) ?? []);
  }

  /** What holding cost them, piece by piece from the oldest. Null: too much of it. Undefined: the look was deleted meanwhile. */
  private async funding(
    look: Waiting,
    { fromMs, untilMs }: { readonly fromMs: number; readonly untilMs: number },
  ): Promise<AccountReading['funding'] | undefined> {
    const { store, source } = this.options;
    const rows: NonNullable<AccountReading['funding']> = [];
    // Older payments come as one line for a whole day, so a piece begins with a day.
    const start = Math.floor(fromMs / DAY_MS) * DAY_MS;
    for (let at = start; at <= untilMs; at += PIECE_MS) {
      if (!(await store.isWanted(look.id))) return undefined;
      const q = { address: look.address, startMs: at, endMs: Math.min(untilMs, at + PIECE_MS - 1) };
      // The last piece may be a single moment.
      const got = q.endMs > q.startMs ? await source.funding(q, this.stopped.signal) : [];
      if (got === null) return null;
      rows.push(...got);
      if (rows.reduce((hours, one) => hours + one.hours, 0) > HOURS_MOST) return null;
      await store.progress(look.id, TRADES_READ + Math.floor(((40 - TRADES_READ) * (q.endMs - start)) / (untilMs - start)));
    }
    return rows;
  }

  /** Null: nobody wants it any more. */
  private async reading(look: Waiting): Promise<Kept | null> {
    const { store, clock = Date.now } = this.options;
    const before = await store.kept(look.person, look.address);
    if (before && clock() - before.readAt.getTime() < FRESH_MS && before.untilMs - before.fromMs >= look.terms.days * DAY_MS) return before;
    if (look.quick) throw new NeedsReading();
    await store.progress(look.id, 5);
    const { now, fromMs, untilMs, reading } = await this.first(look);
    await store.progress(look.id, TRADES_READ);
    const isHeld = reading.fills.length > 0 || reading.open.length > 0;
    const funding = isHeld ? await this.funding(look, { fromMs, untilMs }) : reading.funding;
    this.firsts.delete(look.id);
    // Nobody wants it any more.
    if (funding === undefined) return null;
    const kept: Kept = { fromMs, untilMs, readAt: new Date(now), reading: { ...reading, funding } };
    await store.keep(look, kept);
    await store.progress(look.id, 40);
    return kept;
  }

  /** Past prices are everybody's, so only what nobody has asked for before is read. */
  private async bars({ coin, bar, fromMs, untilMs }: WantedBars, quick: boolean): Promise<readonly BarReading[]> {
    const { store, source } = this.options;
    const kept = await store.bars(coin, bar);
    const { ask, restart } = gapsIn(kept, { fromMs, untilMs }, bar);
    if (quick && ask.length > 0) throw new NeedsReading();
    let rows = restart || !kept ? [] : [...kept.rows];
    for (const span of ask) {
      const got = await source.bars(
        { coin, interval: bar, startMs: Math.max(span.fromMs, span.untilMs - BARS_KEPT * BAR_MS[bar]), endMs: span.untilMs },
        this.stopped.signal,
      );
      rows = [...rows, ...got];
    }
    if (ask.length > 0) {
      const once = new Map(rows.map((row) => [row[0], row]));
      rows = [...once.values()].sort(([a], [b]) => a - b);
      await store.keepBars(coin, bar, {
        fromMs: restart || !kept ? fromMs : Math.min(fromMs, kept.fromMs),
        untilMs: restart || !kept ? untilMs : Math.max(untilMs, kept.untilMs),
        rows,
      });
    }
    return rows.filter(([openMs]) => openMs >= fromMs - BAR_MS[bar] && openMs < untilMs);
  }
}

type Line = 'quick' | 'slow' | 'ahead';
const cannotOf = ({ role }: AccountReading): 'trading_key' | 'never_used' => (role === 'trading key' ? 'trading_key' : 'never_used');
/** Whether there is a trader at this address about whom anything can be told. */
const isTold = ({ role, fills, worth }: AccountReading): boolean => role === 'account' && (fills.length > 0 || worth.length > 0);
/** Ninety days at least, so that a shorter question and the usual one are answered from the same reading. */
const daysRead = ({ days }: Terms): number => Math.max(days, 90);
const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');
