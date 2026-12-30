import type { Terms } from '@intafaced/follow-contract';
import { answer, DAY_MS, HOUR_MS } from '@intafaced/follow-sum';
import type { Amount } from '@intafaced/ledger-client/money';
import { answerOf, cannotAnswer, sumTerms } from './answer.js';
import { SourceError, type BarReading, type Source } from './source.js';
import { gapsIn, type Kept, type Store, type Waiting } from './store.js';
import { BAR_MS, barsFor, coinsOf, tapeOf, type BarName, type WantedBars } from './tape.js';

/** Another question about the same trader is worked out from the same reading for so long. */
export const FRESH_MS = 6 * HOUR_MS;
export const DELAYS_MS = [0, 5_000, 30_000, 300_000];
const TRIES = 5;
const AGAIN_MS = 15_000;
/** Everything the trades and the prices need fits in so many bars of one length. */
const ONE_READ = 4_900;

export interface LooksOptions {
  readonly store: Store;
  readonly source: Source;
  readonly appFeeBps: Amount;
  /** What went wrong, without a word about whose past it was. */
  readonly warn: (what: string) => void;
  readonly clock?: () => number;
}

const pause = (): Promise<void> => new Promise((go) => setImmediate(go));

/** Works through the looks that wait, one after the other. A stop in the middle loses nothing: the next start goes on with the same one. */
export class Looks {
  private readonly stopped = new AbortController();
  private running: Promise<void> | null = null;
  private again: NodeJS.Timeout | null = null;

  constructor(private readonly options: LooksOptions) {}

  /** Somebody asked for one, or the service has just started. */
  wake(): void {
    if (this.running || this.stopped.signal.aborted) return;
    this.running = this.work()
      .catch((error: unknown) => this.later(error))
      .finally(() => (this.running = null));
  }

  async stop(): Promise<void> {
    this.stopped.abort();
    if (this.again) clearTimeout(this.again);
    await this.running;
  }

  private later(error: unknown): void {
    if (this.stopped.signal.aborted) return;
    this.options.warn(error instanceof SourceError ? error.message : `a look could not be worked out: ${nameOf(error)}`);
    this.again = setTimeout(() => this.wake(), AGAIN_MS);
    this.again.unref();
  }

  private async work(): Promise<void> {
    const { store } = this.options;
    for (let look = await store.next(); look && !this.stopped.signal.aborted; look = await store.next()) {
      if (look.tries >= TRIES) {
        await store.fail(look.id, 'Their past could not be read just now. Try again in some minutes.');
        continue;
      }
      try {
        await this.one(look);
      } catch (error) {
        if (this.stopped.signal.aborted) return;
        await store.tried(look.id);
        throw error;
      }
    }
  }

  private async one(look: Waiting): Promise<void> {
    const { store, source, appFeeBps } = this.options;
    const { signal } = this.stopped;
    const kept = await this.reading(look);
    const { reading, untilMs, readAt } = kept;
    const terms = sumTerms(look.terms, { untilMs, appFeeBps });
    if (reading.role !== 'account' || (reading.fills.length === 0 && reading.worth.length === 0)) {
      const cannot = reading.role === 'trading key' ? 'trading_key' : 'never_used';
      return store.finish(look.id, { answer: cannotAnswer(cannot, look.terms, terms), readAt });
    }
    const coins = coinsOf(reading, terms);
    const markets = coins.length === 0 ? [] : await source.markets(coins, signal);
    const followed = coins.filter((coin) => markets.some((one) => one.coin === coin && one.exchangeFeeBps !== null));
    const wanted = barsFor(reading, followed, terms);
    const bars = new Map<string, Map<BarName, readonly BarReading[]>>();
    for (const [at, one] of wanted.entries()) {
      // Somebody who deletes a look meanwhile doesn't wait for anything any more, and those behind it do.
      if (!(await store.isWanted(look.id))) return;
      const lengths = bars.get(one.coin) ?? new Map<BarName, readonly BarReading[]>();
      bars.set(one.coin, lengths.set(one.bar, await this.bars(one)));
      await store.progress(look.id, 40 + Math.floor((55 * (at + 1)) / wanted.length));
    }
    const { tape, gapsUnknown } = tapeOf(reading, markets, bars);
    const got = await answer(tape, terms, { delaysMs: DELAYS_MS, pause });
    await store.finish(look.id, { answer: answerOf(got, { tape, terms: look.terms, sum: terms, gapsUnknown }), readAt });
  }

  private async reading(look: Waiting): Promise<Kept> {
    const { store, source, clock = Date.now } = this.options;
    const now = clock();
    const untilMs = Math.floor(now / HOUR_MS) * HOUR_MS;
    const before = await store.kept(look.person, look.address);
    if (before && now - before.readAt.getTime() < FRESH_MS && before.untilMs - before.fromMs >= look.terms.days * DAY_MS) return before;
    await store.progress(look.id, 5);
    const fromMs = untilMs - daysRead(look.terms) * DAY_MS;
    const reading = await source.account({ address: look.address, startMs: fromMs, endMs: untilMs }, this.stopped.signal);
    const kept: Kept = { fromMs, untilMs, readAt: new Date(now), reading };
    await store.keep(look, kept);
    await store.progress(look.id, 40);
    return kept;
  }

  /** Past prices are everybody's, so only what nobody has asked for before is read. */
  private async bars({ coin, bar, fromMs, untilMs }: WantedBars): Promise<readonly BarReading[]> {
    const { store, source } = this.options;
    const kept = await store.bars(coin, bar);
    const { ask, restart } = gapsIn(kept, { fromMs, untilMs }, bar);
    let rows = restart || !kept ? [] : [...kept.rows];
    for (const span of ask) {
      const got = await source.bars(
        { coin, interval: bar, startMs: Math.max(span.fromMs, span.untilMs - ONE_READ * BAR_MS[bar]), endMs: span.untilMs },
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
