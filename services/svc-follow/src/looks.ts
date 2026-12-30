import type { Terms } from '@intafaced/follow-contract';
import { answer, DAY_MS, HOUR_MS, untoldDays, type Run } from '@intafaced/follow-sum';
import type { Amount } from '@intafaced/ledger-client/money';
import { answerOf, cannotAnswer, hasOthers, isTold, settledAnswer, soFarOf, sumTerms } from './answer.js';
import { SourceError, type AccountReading, type BarReading, type MarketReading, type Source } from './source.js';
import { gapsIn, TRADES_READ, type End, type Kept, type Store, type Waiting } from './store.js';
import {
  BAR_MS,
  BARS_KEPT,
  MARKETS_MOST,
  barsFor,
  coinsOf,
  PAID_WITHIN_MS,
  piecesOf,
  ratesFor,
  tapeOf,
  type BarName,
  type WantedBars,
} from './tape.js';

/** Another question about the same trader is worked out from the same reading for so long. */
export const FRESH_MS = 6 * HOUR_MS;
export const DELAYS_MS = [0, 5_000, 30_000, 300_000];
const TRIES = 5;
/** Until one that could not be read is tried again, and twice as long each time after that. */
const AGAIN_MS = 15_000;
const FAILED = 'Their past could not be read just now. Try again in some minutes.';
/** So often the exchange is asked for one look in a row. Somebody on many markets needs hundreds, and lets those behind them go in between. */
const ASKS_IN_A_ROW = 12;
/** The exchange's books are opened for so many markets at once. */
const BOOKS_AT_ONCE = 10;

export interface LooksOptions {
  readonly store: Store;
  readonly source: Source;
  readonly appFeeBps: Amount;
  /** What went wrong, without a word about whose past it was. */
  readonly warn: (what: string) => void;
  /** One is over, and its person may have to be told. */
  readonly over?: () => void;
  readonly clock?: () => number;
  readonly againMs?: number;
}

const pause = (): Promise<void> => new Promise((go) => setImmediate(go));

/** What the exchange tells of a trader at once: all but what holding cost them. */
interface First {
  readonly now: number;
  readonly fromMs: number;
  readonly untilMs: number;
  readonly reading: AccountReading;
}
/** A quick look that needs something nobody has read yet. */
class NeedsReading extends Error {}
/** Enough was read for one look, and somebody else waits. What was read stays. */
class LetsOthersGo extends Error {}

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
  /** Being read this moment. What has been read is kept by the store. */
  private readonly firsts = new Map<string, Promise<First>>();
  /** What is asked for a look this moment, and how to stop it when its person deletes it. */
  private readonly asking = new Map<AbortController, string>();
  /** The fee and the gap of a market hold for as long as a reading does, so another question waits for nobody. */
  private readonly known = new Map<string, { readonly atMs: number; readonly market: MarketReading }>();
  /** How often the slow line asked for the look it is at. */
  private asks = 0;
  private again: { readonly timer: NodeJS.Timeout; readonly atMs: number } | null = null;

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

  /** Their person deleted them, so nothing more is asked of the exchange for them. */
  drop(ids: readonly string[]): void {
    for (const [asked, id] of this.asking) if (ids.includes(id)) asked.abort();
  }

  freshSince(): Date {
    return new Date((this.options.clock ?? Date.now)() - FRESH_MS);
  }

  async stop(): Promise<void> {
    this.stopped.abort();
    if (this.again) clearTimeout(this.again.timer);
    await Promise.all(this.running.values());
  }

  private later(error: unknown): void {
    if (this.stopped.signal.aborted) return;
    this.warn(error);
    this.wakeIn(this.options.againMs ?? AGAIN_MS);
  }

  private warn(error: unknown): void {
    this.options.warn(error instanceof SourceError ? error.message : `a look could not be worked out: ${nameOf(error)}`);
  }

  private wakeIn(ms: number): void {
    const atMs = Date.now() + ms;
    if (this.stopped.signal.aborted || (this.again && this.again.atMs <= atMs)) return;
    if (this.again) clearTimeout(this.again.timer);
    const timer = setTimeout(() => {
      this.again = null;
      this.wake();
    }, ms);
    timer.unref();
    this.again = { timer, atMs };
  }

  /** What went wrong with one look concerns nobody else: it steps aside, and is tried again some times, each time later. */
  private async broke(look: Waiting, error: unknown): Promise<void> {
    const { store, againMs = AGAIN_MS } = this.options;
    const tries = await store.tried(look.id, againMs);
    if (tries === null) return;
    this.warn(error);
    if (tries >= TRIES) await this.fail(look);
  }

  private async fail({ id }: Waiting): Promise<void> {
    await this.options.store.fail(id, FAILED);
    this.options.over?.();
  }

  /** Those whose time came after the line was found empty are among them, or nobody would wake up for them. */
  private async comeBack(quick: boolean): Promise<void> {
    const ms = await this.options.store.nextTryMs(quick);
    if (ms !== null) this.wakeIn(Math.max(ms, 10));
  }

  /** Asks something for a look. It stops with the service, and when the person deletes the look. */
  private async during<T>({ id }: Waiting, ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const own = new AbortController();
    this.asking.set(own, id);
    return ask(AbortSignal.any([this.stopped.signal, own.signal])).finally(() => this.asking.delete(own));
  }

  private async work(quick: boolean): Promise<void> {
    const { store } = this.options;
    for (let look = await store.next(quick); look && !this.stopped.signal.aborted; look = await store.next(quick)) {
      if (look.tries >= TRIES) {
        await this.fail(look);
        continue;
      }
      this.asks = 0;
      const began = performance.now();
      try {
        await this.one(look, began);
      } catch (error) {
        // What this round took counts, whoever ended it.
        if (!quick) await store.spent(look.id, since(began));
        if (this.stopped.signal.aborted) return;
        if (error instanceof LetsOthersGo) {
          await store.letOthersGo(look.id);
          continue;
        }
        if (error instanceof NeedsReading) {
          await store.needsReading(look.id);
          this.wake();
          continue;
        }
        await this.broke(look, error);
      }
    }
    await this.comeBack(quick);
  }

  /** Between two questions of the slow line. */
  private takesTurns({ quick }: Waiting): void {
    if (!quick && this.asks >= ASKS_IN_A_ROW) throw new LetsOthersGo();
  }

  private async ahead(): Promise<void> {
    const { store, appFeeBps } = this.options;
    let isBroken = false;
    for (
      let look = await store.untold(this.freshSince());
      look && !this.stopped.signal.aborted;
      look = await store.untold(this.freshSince())
    ) {
      try {
        const { now, untilMs, reading } = await this.first(look);
        const settled = settledAnswer(reading, look.terms, sumTerms(look.terms, { untilMs, appFeeBps }));
        if (settled) await this.done(look, { answer: settled, readAt: new Date(now) });
      } catch (error) {
        if (this.stopped.signal.aborted) return;
        await this.broke(look, error);
        isBroken = true;
      }
    }
    if (!isBroken) return;
    // One that broke here is tried again in the slow line. While that is at work it looks once more when it is done, and else it is woken in time.
    if (this.running.has('slow')) this.joined.add('slow');
    else await this.comeBack(false);
  }

  /** Asked for once, whoever comes for it first, and kept until the look is answered. What is certain by it is told right away. */
  private first(look: Waiting): Promise<First> {
    const before = this.firsts.get(look.id);
    if (before) return before;
    const { store, source, appFeeBps, clock = Date.now } = this.options;
    const read = (async (): Promise<First> => {
      const begun = await store.begun(look.id);
      if (begun && clock() - begun.readAt.getTime() < FRESH_MS) return { ...begun, now: begun.readAt.getTime() };
      const now = clock();
      // The last whole hour whose payments are told already.
      const untilMs = Math.floor((now - PAID_WITHIN_MS) / HOUR_MS) * HOUR_MS;
      const fromMs = untilMs - daysRead(look.terms) * DAY_MS;
      const reading = await this.during(look, (signal) =>
        source.account({ address: look.address, startMs: fromMs, endMs: untilMs }, signal),
      );
      await store.begin(look.id, { fromMs, untilMs, readAt: new Date(now), reading });
      if (isTold(reading)) await store.soFar(look.id, soFarOf(reading, sumTerms(look.terms, { untilMs, appFeeBps })));
      return { now, fromMs, untilMs, reading };
    })();
    this.firsts.set(look.id, read);
    const over = () => void this.firsts.delete(look.id);
    read.then(over, over);
    return read;
  }

  private async one(look: Waiting, began: number): Promise<void> {
    const { store, appFeeBps } = this.options;
    const kept = await this.reading(look);
    if (kept === null) return;
    const { reading, untilMs, readAt } = kept;
    const terms = sumTerms(look.terms, { untilMs, appFeeBps });
    // This much is certain. Where nobody can say more, it is all there is.
    if (isTold(reading)) await store.soFar(look.id, soFarOf(reading, terms));
    const settled = settledAnswer(reading, look.terms, terms);
    if (settled) return this.done(look, { answer: settled, readAt });
    const coins = coinsOf(reading, terms);
    const markets = coins.length === 0 ? [] : await this.during(look, (signal) => this.markets(coins, signal));
    const followed = coins.filter((coin) => markets.some((one) => one.coin === coin && one.exchangeFeeBps !== null));
    if (followed.length > MARKETS_MOST) return this.done(look, { answer: cannotAnswer('too_many_markets', look.terms, terms), readAt });
    const wanted = barsFor(reading, followed, terms);
    const bars = new Map<string, Map<BarName, readonly BarReading[]>>();
    for (const [at, one] of wanted.entries()) {
      // Somebody who deletes a look meanwhile doesn't wait for anything any more, and those behind it do.
      if (!(await store.isWanted(look.id))) return;
      const lengths = bars.get(one.coin) ?? new Map<BarName, readonly BarReading[]>();
      bars.set(one.coin, lengths.set(one.bar, await this.bars(one, look)));
      await store.progress(look.id, 40 + Math.floor((55 * (at + 1)) / wanted.length));
    }
    const bitcoin = await this.bars({ coin: 'BTC', bar: '1h', fromMs: terms.fromMs - 3 * HOUR_MS, untilMs: terms.untilMs }, look);
    const { tape: first, gapsUnknown } = tapeOf(reading, markets, bars);
    const told = await this.rates(look, kept, await untoldDays(first, terms, { delaysMs: DELAYS_MS, pause }));
    if (told === undefined) return;
    const { tape } = tapeOf(told, markets, bars);
    const got = await answer(tape, terms, { delaysMs: DELAYS_MS, pause, isWhole: !hasOthers(told) });
    await this.done(look, {
      answer: answerOf(got, { tape, reading: told, terms: look.terms, sum: terms, gapsUnknown, bitcoin }),
      readAt,
      ...(look.quick ? {} : { tookMs: since(began) }),
    });
  }

  /** Another question about the same trader that waited goes on at once. */
  private async done(look: Waiting, end: End): Promise<void> {
    await this.options.store.finish(look.id, end);
    this.options.over?.();
    this.wake();
  }

  private async markets(coins: readonly string[], signal: AbortSignal): Promise<readonly MarketReading[]> {
    const { source, clock = Date.now } = this.options;
    const atMs = clock();
    const fresh = (coin: string) => {
      const known = this.known.get(coin);
      return known && atMs - known.atMs < FRESH_MS ? known.market : null;
    };
    const missing = coins.filter((coin) => fresh(coin) === null);
    const read: MarketReading[] = [];
    for (let at = 0; at < missing.length; at += BOOKS_AT_ONCE)
      read.push(...(await source.markets(missing.slice(at, at + BOOKS_AT_ONCE), signal)));
    // One without a live book just now is asked for again the next time.
    for (const market of read) if (market.gapBps !== null || market.exchangeFeeBps === null) this.known.set(market.coin, { atMs, market });
    return coins.flatMap((coin) => fresh(coin) ?? read.find((one) => one.coin === coin) ?? []);
  }

  /** What holding cost them, piece by piece from the oldest. Null: more than anybody reads. Undefined: the look was deleted meanwhile. */
  private async funding(
    look: Waiting,
    { reading, ...span }: Pick<First, 'reading' | 'fromMs' | 'untilMs'>,
  ): Promise<AccountReading['funding'] | undefined> {
    const { store, source } = this.options;
    // What was read before something went wrong isn't read again.
    const before = (await store.begun(look.id))?.funding ?? [];
    const rows: NonNullable<AccountReading['funding']> = [];
    const pieces = piecesOf(reading, span);
    for (const [at, piece] of pieces.entries()) {
      if (!(await store.isWanted(look.id))) return undefined;
      const known = before[at];
      if (!known) {
        this.takesTurns(look);
        this.asks += 1;
      }
      const got = known ?? (await this.during(look, (signal) => source.funding({ address: look.address, ...piece }, signal)));
      if (got === null) return null;
      if (!known) await store.paidPiece(look.id, got);
      rows.push(...got);
      await store.progress(look.id, TRADES_READ + Math.floor(((40 - TRADES_READ) * (at + 1)) / pieces.length));
    }
    return rows;
  }

  /**
   * Where their own payments don't tell what an hour cost whoever follows, the rate for everybody does. Which hours those are shows only once the
   * prices are there. Undefined: the look was deleted meanwhile.
   */
  private async rates(look: Waiting, kept: Kept, untold: Run['untold']): Promise<AccountReading | undefined> {
    // Of a day whose rates are there already, something else is missing, and no second reading tells it.
    const known = new Set(kept.reading.rates.map(({ coin, atMs }) => `${coin} ${Math.floor(atMs / DAY_MS)}`));
    const reads = ratesFor(
      untold.filter(({ coin, dayMs }) => !known.has(`${coin} ${dayMs / DAY_MS}`)),
      kept,
    );
    if (reads.length === 0) return kept.reading;
    if (look.quick) throw new NeedsReading();
    const rows = [...kept.reading.rates];
    for (const read of reads) {
      if (!(await this.options.store.isWanted(look.id))) return undefined;
      this.asks += 1;
      const got = await this.during(look, (signal) => this.options.source.rates(read, signal)).catch((error: unknown) => {
        // A market of which the exchange tells no rates: those hours stay unknown, and the answer says so.
        if (error instanceof SourceError && error.code === 'wrong') return [];
        throw error;
      });
      rows.push(...got);
    }
    const reading = { ...kept.reading, rates: rows };
    await this.options.store.keep(look, { ...kept, reading });
    return reading;
  }

  /** Null: the first part has settled it already, or nobody wants it any more. */
  private async reading(look: Waiting): Promise<Kept | null> {
    const { store, appFeeBps, clock = Date.now } = this.options;
    const before = await store.kept(look.person, look.address);
    if (before && clock() - before.readAt.getTime() < FRESH_MS && before.untilMs - before.fromMs >= look.terms.days * DAY_MS) return before;
    if (look.quick) throw new NeedsReading();
    await store.progress(look.id, 5);
    const { now, fromMs, untilMs, reading } = await this.first(look);
    const settled = settledAnswer(reading, look.terms, sumTerms(look.terms, { untilMs, appFeeBps }));
    if (settled) {
      await this.done(look, { answer: settled, readAt: new Date(now) });
      return null;
    }
    await store.progress(look.id, TRADES_READ);
    const funding = await this.funding(look, { reading, fromMs, untilMs });
    // Nobody wants it any more.
    if (funding === undefined) return null;
    const kept: Kept = { fromMs, untilMs, readAt: new Date(now), reading: { ...reading, funding } };
    await store.keep(look, kept);
    await store.progress(look.id, 40);
    return kept;
  }

  /** Past prices are everybody's, so only what nobody has asked for before is read. */
  private async bars({ coin, bar, fromMs, untilMs }: WantedBars, look: Waiting): Promise<readonly BarReading[]> {
    const { store, source } = this.options;
    const kept = await store.bars(coin, bar);
    const { ask, restart } = gapsIn(kept, { fromMs, untilMs }, bar);
    if (look.quick && ask.length > 0) throw new NeedsReading();
    let rows = restart || !kept ? [] : [...kept.rows];
    let known = restart || !kept ? { fromMs, untilMs } : { fromMs: kept.fromMs, untilMs: kept.untilMs };
    for (const span of ask) {
      this.takesTurns(look);
      this.asks += 1;
      const got = await this.during(look, (signal) =>
        source.bars(
          { coin, interval: bar, startMs: Math.max(span.fromMs, span.untilMs - BARS_KEPT * BAR_MS[bar]), endMs: span.untilMs },
          signal,
        ),
      );
      const once = new Map([...rows, ...got].map((row) => [row[0], row]));
      rows = [...once.values()].sort(([a], [b]) => a - b);
      known = { fromMs: Math.min(span.fromMs, known.fromMs), untilMs: Math.max(span.untilMs, known.untilMs) };
      await store.keepBars(coin, bar, { ...known, rows });
    }
    return rows.filter(([openMs]) => openMs >= fromMs - BAR_MS[bar] && openMs < untilMs);
  }
}

type Line = 'quick' | 'slow' | 'ahead';
/** Ninety days at least, so that a shorter question and the usual one are answered from the same reading. */
const daysRead = ({ days }: Terms): number => Math.max(days, 90);
const since = (began: number): number => Math.round(performance.now() - began);
const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'unknown');
