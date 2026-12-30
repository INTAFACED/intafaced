import type { FollowAnswer, Terms } from '@intafaced/follow-contract';
import { answer, DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import type { Amount } from '@intafaced/ledger-client/money';
import { answerOf, cannotAnswer, soFarOf, sumTerms } from './answer.js';
import { SourceError, type BarReading, type MarketReading, type Source } from './source.js';
import { gapsIn, type Kept, type Store, type Waiting } from './store.js';
import { BAR_MS, BARS_KEPT, MARKETS_MOST, barsFor, coinsOf, tapeOf, type BarName, type WantedBars } from './tape.js';

/** Another question about the same trader is worked out from the same reading for so long. */
export const FRESH_MS = 6 * HOUR_MS;
export const DELAYS_MS = [0, 5_000, 30_000, 300_000];
const TRIES = 5;
const AGAIN_MS = 15_000;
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

/** A quick look that needs something nobody has read yet. */
class NeedsReading extends Error {}

/**
 * Works through the looks that wait, in two lines: one for traders that have to be read, which takes minutes, and one for another question about a
 * trader who has been read already. Each goes one after the other. A stop in the middle loses nothing: the next start goes on with the same one.
 */
export class Looks {
  private readonly stopped = new AbortController();
  private readonly running = new Map<boolean, Promise<void>>();
  /** Lines that somebody joined while they were being worked through. */
  private readonly joined = new Set<boolean>();
  /** The fee and the gap of a market hold for as long as a reading does, so another question waits for nobody. */
  private readonly known = new Map<string, { readonly atMs: number; readonly market: MarketReading }>();
  private again: NodeJS.Timeout | null = null;

  constructor(private readonly options: LooksOptions) {}

  /** Somebody asked for one, or the service has just started. */
  wake(): void {
    for (const quick of [true, false]) {
      if (this.stopped.signal.aborted) return;
      if (this.running.has(quick)) {
        this.joined.add(quick);
        continue;
      }
      const work = this.work(quick)
        .catch((error: unknown) => {
          this.joined.delete(quick);
          this.later(error);
        })
        .finally(() => {
          this.running.delete(quick);
          // Whoever came after the last look was taken and before the line was closed is served as well.
          if (this.joined.delete(quick)) this.wake();
        });
      this.running.set(quick, work);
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

  private async one(look: Waiting): Promise<void> {
    const { store, appFeeBps } = this.options;
    const kept = await this.reading(look);
    const { reading, untilMs, readAt } = kept;
    const terms = sumTerms(look.terms, { untilMs, appFeeBps });
    if (reading.role !== 'account' || (reading.fills.length === 0 && reading.worth.length === 0)) {
      const cannot = reading.role === 'trading key' ? 'trading_key' : 'never_used';
      return this.done(look, { answer: cannotAnswer(cannot, look.terms, terms), readAt });
    }
    // Minutes go by from here on, and this much is certain already. Where nobody can say more, it is all there is.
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

  private async reading(look: Waiting): Promise<Kept> {
    const { store, source, clock = Date.now } = this.options;
    const now = clock();
    const untilMs = Math.floor(now / HOUR_MS) * HOUR_MS;
    const before = await store.kept(look.person, look.address);
    if (before && now - before.readAt.getTime() < FRESH_MS && before.untilMs - before.fromMs >= look.terms.days * DAY_MS) return before;
    if (look.quick) throw new NeedsReading();
    await store.progress(look.id, 5);
    const fromMs = untilMs - daysRead(look.terms) * DAY_MS;
    const reading = await source.account({ address: look.address, startMs: fromMs, endMs: untilMs }, this.stopped.signal);
    const kept: Kept = { fromMs, untilMs, readAt: new Date(now), reading };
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

/** Ninety days at least, so that a shorter question and the usual one are answered from the same reading. */
const daysRead = ({ days }: Terms): number => Math.max(days, 90);
const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');
