import { DAY_MS, growBars, joinBars, openOfBars } from './bars.js';
import { intervalMsOf } from './door.js';
import { CANDLES_PER_READ } from './info.js';
import { MarketReaderError, type KeptCandles, type KeptChart, type ReadTurn, type RealCandle, type RealTrade } from './types.js';

const MINUTE_MS = 60_000;
/** External: the exchange has no candle older than this many bars. */
const OLDEST_BARS = CANDLES_PER_READ;
/** Longer bars have no fixed length, so live trades can't start one. */
const LONGEST_LIVE_MS = 7 * DAY_MS;
/** The trade service waits five seconds for an answer. A read goes on after that, so whoever asks again gets it. */
const PERSON_WAITS_MS = 4_000;
const MONEY_WAITS_MS = 15_000;
/** An owed hour has a small share of each minute, and waits for it. */
const OWED_WAITS_MS = 120_000;
/** Replay lookups run on their own low-priority budget (60s window rollover) and cancel cooperatively via signal instead of cutting off early. */
const REPLAY_WAITS_MS = 75_000;
/** Keep recently fetched historical replay slices in memory briefly so repeated lookups across accounts reuse closed bars at zero weight. */
const REPLAY_SLICE_TTL_MS = 15 * MINUTE_MS;
const REPLAY_SLICE_KEYS = 60;
const REPLAY_SLICE_PER_KEY = 8;
/** Without live trades a chart is read again this often. */
const UNHEARD_FRESH_MS = 15_000;
const FAILED_MS = 2_000;
/** A trade made while a read was on its way may be missing from a volume: a chart somebody still looks at is then checked once. */
const CHECKED_AFTER_MS = 120_000;
/** Whatever is older than this has been heard, or the reader knows that it hears nothing. */
const HEARD_LATE_MS = 30_000;
const REPAIR_REACH_MS = 3 * DAY_MS;
const OWN_MINUTES = 5;
const RECENT_MS = 30_000;
/**
 * The app reads at most 720 bars at once. A chart keeps only its newest once nobody has read further back lately. Our own services count
 * too: whoever asked for a long history and was told that it is on its way comes back for it minutes later.
 */
const MOST_BARS = 1_000;
const KEPT_BARS = 500;
const PAGED_BACK_MS = 600_000;
/**
 * About 250 MB. With less than all of the charts together (800,000 rows on 26 Dec 2026) markets were let go of and read again without end, and that
 * took all of what nobody waits for.
 */
const MOST_ROWS = 1_200_000;
const SAVE_EVERY_MS = 5_000;
const SAVE_CHARTS_PER_TICK = 12;
const SAVE_BARS_PER_TICK = 2_000;

/** What is read before anybody asks: a year of days of every market, and every timeframe the app draws of those most traded. */
const AHEAD_DAYS = 402;
const AHEAD_BARS = 240;
const AHEAD_INTERVALS = ['1h', '15m', '5m', '1m', '4h', '1w', '30m', '2h', '12h', '3m'];
const AHEAD_MARKETS = 100;
const AHEAD_AGAIN_MS = 600_000;

/**
 * The search for the costliest ten minutes of an account goes through 4,800 minutes of each of its markets. Read anew for every account they weigh 100
 * a market, and six markets had somebody wait for the next minute's room. So the most traded markets keep them, and live trades carry them on: of
 * these many they are read before anybody asks, of the others of `AHEAD_MARKETS` by the first search that needs them.
 */
const SEARCH_MARKETS = 60;
const SEARCH_INTERVAL = '1m';
const SEARCH_BARS = 4_850;
const SEARCH_KEPT_BARS = 4_900;
const SEARCH_MOST_BARS = 6_000;

interface Chart {
  readonly interval: string;
  readonly barMs: number;
  rows: RealCandle[];
  fromMs: number;
  /** Every trade up to here is in the rows. */
  wholeToMs: number;
  /** Every trade since then is, too: they are heard live. */
  live: boolean;
  /** The newest read, and when its answer came. A trade made before the answer may already be in it. */
  readAtMs: number;
  answeredMs: number;
  /** One of those trades was left out of the volume. */
  unsure: boolean;
  usedMs: number;
  pagedMs: number;
  savedMs: number;
  /** Upper bound (exclusive) of backfilled older bars not yet saved, or -Infinity when clean. */
  dirtyOlderToMs: number;
}

interface SaveBudget {
  readonly charts: number;
  readonly bars: number;
}

interface MarketChart {
  readonly coin: string;
  readonly chart: Chart;
}

interface PendingSave {
  readonly chart: Chart;
  readonly kept: KeptChart;
  readonly nextSavedMs: number;
  readonly dirtyOlderToMs: number;
}

interface Market {
  readonly coin: string;
  readonly charts: Map<string, Chart>;
  /** Live trades are heard from here on without a gap; null while they are not. */
  heardSinceMs: number | null;
  /** The newest minutes, made from the heard trades alone. */
  own: RealCandle[];
  recent: { readonly trade: RealTrade; readonly atMs: number }[];
  aheadAgainMs: number;
  /** What is kept of its charts has been taken in. */
  loaded: boolean;
}

interface ReplaySliceEntry {
  readonly fetchedAtMs: number;
  readonly fromMs: number;
  readonly toMs: number;
  readonly rows: readonly RealCandle[];
}

/** One read that everybody who needs it waits for. */
interface Job {
  readonly done: Promise<void>;
  /** One more asks for it: it moves to the front. */
  want(turn: ReadTurn): void;
  /** Cooperative waiter tracking so aborting every replay waiter cancels an un-upgraded replay-only read cleanly. */
  attach(turn: ReadTurn, signal?: AbortSignal): () => void;
}

export interface CandleWindow {
  readonly coin: string;
  readonly interval: string;
  readonly startMs: number;
  readonly endMs: number;
}
export type CandleAsk = CandleWindow & { readonly turn: ReadTurn; readonly signal?: AbortSignal };
export interface CandlesSoFar {
  /** Oldest first. */
  readonly rows: readonly RealCandle[];
  readonly wholeToMs: number;
}

export interface CandleSource {
  ask(want: CandleWindow, turn: ReadTurn, signal?: AbortSignal): { readonly answer: Promise<RealCandle[]>; want(turn: ReadTurn): void };
  waitMs(): number;
}
interface Taken {
  readonly rows: RealCandle[];
  readonly askedMs: number;
  readonly exact?: boolean;
}
type Read = (want: CandleWindow) => Promise<RealCandle[]>;

const dayOf = (timeMs: number): number => Math.floor(timeMs / DAY_MS) * DAY_MS;
const minuteOf = (timeMs: number): number => Math.floor(timeMs / MINUTE_MS) * MINUTE_MS;
const before = (rows: readonly RealCandle[], openMs: number): RealCandle[] => rows.filter((row) => row.openMs < openMs);
const backKey = (coin: string, interval: string): string => `${coin} ${interval} back`;
const isBusy = (error: unknown): boolean => error instanceof MarketReaderError && error.code === 'busy';
const isAborted = (error: unknown): boolean => error instanceof MarketReaderError && error.code === 'aborted';
const openOf = (chart: Chart) => openOfBars(chart.barMs, chart.rows[0]?.openMs);
const saveRank = (chart: Chart): number => (chart.dirtyOlderToMs > Number.NEGATIVE_INFINITY ? Number.NEGATIVE_INFINITY : chart.savedMs);
const compareSaveRank = (a: MarketChart, b: MarketChart): number => {
  const ra = saveRank(a.chart);
  const rb = saveRank(b.chart);
  return ra < rb ? -1 : ra > rb ? 1 : 0;
};

/**
 * The candles of every market. Each is read from the exchange once: closed bars never change, and live trades keep the newest
 * ones right. When trades were missed, one read of the minutes since that day began puts every timeframe of a market right.
 */
export class Candles {
  private readonly markets = new Map<string, Market>();
  private readonly jobs = new Map<string, Job>();
  private readonly replaySlices = new Map<string, ReplaySliceEntry[]>();
  private readonly failed = new Map<string, { readonly atMs: number; readonly error: unknown }>();
  private readingAhead = false;
  private ranked: readonly string[] = [];
  /** The markets that keep the minutes a search goes through. */
  private searched: ReadonlySet<string> = new Set();
  private savedAtMs = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly source: CandleSource,
    private readonly clock: () => number,
    private readonly kept: KeptCandles | null,
  ) {}

  /** Oldest first. */
  rows(ask: CandleAsk): Promise<readonly RealCandle[]> {
    const waits: Partial<Record<ReadTurn, number>> = { first: MONEY_WAITS_MS, owed: OWED_WAITS_MS, replay: REPLAY_WAITS_MS };
    const budgetMs = waits[ask.turn] ?? PERSON_WAITS_MS;
    return this.until(ask, this.clock() + budgetMs);
  }

  /**
   * What is held of a chart after at most `patienceMs`, and until when it is whole. What it still misses then is read for the next time.
   * With nothing held it waits.
   */
  async soFar(ask: CandleAsk, patienceMs = 0): Promise<CandlesSoFar> {
    if (ask.signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    const market = this.market(ask.coin);
    const { chart, job, endMs } = this.heldFor(market, ask);
    if (!chart) {
      if (ask.turn === 'replay') throw new MarketReaderError('busy', 'this chart is on its way', this.source.waitMs());
      return { rows: await this.rows(ask), wholeToMs: endMs };
    }
    if (job !== null && patienceMs > 0) {
      job.want(ask.turn);
      const detach = job.attach(ask.turn, ask.signal);
      try {
        await this.within(job.done, patienceMs, ask.signal).catch((err: unknown) => {
          if (isAborted(err)) throw err;
        });
      } finally {
        detach();
      }
      return this.soFar(ask);
    }
    if (ask.turn !== 'later' && ask.turn !== 'replay') chart.usedMs = this.clock();
    const rows = chart.rows.filter((row) => row.openMs >= ask.startMs && row.openMs <= endMs);
    if (job === null) return { rows, wholeToMs: endMs };
    job.want(ask.turn);
    // without the bar that was open then, nobody can tell a quiet time from one that wasn't kept
    const openMs = openOf(chart)(chart.wholeToMs) ?? chart.fromMs;
    return { rows, wholeToMs: (chart.rows.at(-1)?.openMs ?? 0) >= openMs ? chart.wholeToMs : openMs };
  }

  /** The chart held for this, null when it doesn't reach back that far, and the read it still misses. */
  private heldFor(market: Market, ask: CandleAsk): { readonly chart: Chart | null; readonly job: Job | null; readonly endMs: number } {
    const endMs = Math.min(ask.endMs, this.clock());
    const chart = this.chart(market, ask.interval);
    if (!chart || ask.startMs < chart.fromMs) return { chart: null, job: null, endMs };
    return { chart, job: this.missing(market, chart, { ...ask, endMs }), endMs };
  }

  /** From `sinceMs` on every trade of this coin is heard; with null, none is. */
  hears(coin: string, sinceMs: number | null): void {
    const market = this.market(coin);
    const heardToMs = Math.min(this.clock() - HEARD_LATE_MS, sinceMs ?? Number.POSITIVE_INFINITY);
    for (const chart of market.charts.values()) {
      if (chart.live) chart.wholeToMs = Math.max(chart.wholeToMs, heardToMs);
      chart.live = false;
    }
    market.heardSinceMs = sinceMs;
    market.own = [];
    market.recent = [];
  }

  /** New trades, oldest first. */
  grow(coin: string, trades: readonly RealTrade[]): void {
    const market = this.markets.get(coin);
    if (!market || market.heardSinceMs === null) return;
    const atMs = this.clock();
    market.recent = market.recent.filter((heard) => atMs - heard.atMs < RECENT_MS);
    for (const trade of trades) {
      market.recent.push({ trade, atMs });
      growBars(market.own, trade, { barMs: MINUTE_MS, openOf: minuteOf, counts: true });
      for (const chart of market.charts.values()) if (chart.live) this.take(chart, trade);
    }
    market.own = market.own.slice(-OWN_MINUTES);
  }

  /** Once a second. `coins` are the markets the reader follows, the most traded first. */
  tick(coins: readonly string[]): void {
    if (coins !== this.ranked) {
      this.ranked = coins;
      this.searched = new Set(coins.slice(0, AHEAD_MARKETS));
    }
    if (this.clock() - this.savedAtMs >= SAVE_EVERY_MS) {
      this.flush({ charts: SAVE_CHARTS_PER_TICK, bars: SAVE_BARS_PER_TICK });
    }
    this.readForSearches(coins);
    if (this.readingAhead) return;
    this.readingAhead = true;
    void this.readAhead(coins).finally(() => {
      this.readingAhead = false;
    });
  }

  /** Keeps all unsaved bars synchronously, and forgets what is too much to hold. */
  save(): void {
    this.flush(null);
  }

  /** Flushes every remaining dirty chart synchronously before shutdown. */
  close(): void {
    this.save();
  }

  private flush(budget: SaveBudget | null): void {
    const now = this.clock();
    this.savedAtMs = now;
    const all = this.maintain(now);
    if (this.kept) this.persist(all, budget);
    this.evict(all);
  }

  private maintain(now: number): MarketChart[] {
    const all: MarketChart[] = [];
    for (const { coin, charts } of this.markets.values()) {
      for (const chart of charts.values()) {
        if (chart.live) chart.wholeToMs = Math.max(chart.wholeToMs, now - HEARD_LATE_MS);
        const long = this.isSearched(coin, chart.interval);
        if (chart.rows.length > (long ? SEARCH_MOST_BARS : MOST_BARS) && now - chart.pagedMs >= PAGED_BACK_MS) {
          chart.rows = chart.rows.slice(long ? -SEARCH_KEPT_BARS : -KEPT_BARS);
          chart.fromMs = chart.rows[0]?.openMs ?? chart.fromMs;
        }
        all.push({ coin, chart });
      }
    }
    return all;
  }

  private isDirty(chart: Chart): boolean {
    if (chart.dirtyOlderToMs > Number.NEGATIVE_INFINITY) return true;
    const wholeToMs = chart.unsure ? Math.min(chart.wholeToMs, chart.readAtMs) : chart.wholeToMs;
    return wholeToMs > chart.savedMs;
  }

  private persist(all: readonly MarketChart[], budget: SaveBudget | null): void {
    if (!this.kept) return;
    const dirty = all.filter(({ chart }) => this.isDirty(chart));
    if (dirty.length === 0) return;
    if (budget !== null) dirty.sort(compareSaveRank);
    const batch: PendingSave[] = [];
    let batchBars = 0;
    for (const { coin, chart } of dirty) {
      if (budget !== null && batch.length >= budget.charts) break;
      const item = this.pending(coin, chart);
      if (item === null) continue;
      if (budget !== null && batch.length > 0 && batchBars + item.kept.rows.length > budget.bars) break;
      batch.push(item);
      batchBars += item.kept.rows.length;
    }
    if (batch.length === 0) return;
    this.kept.save(batch.map((item) => item.kept));
    for (const item of batch) {
      item.chart.savedMs = item.nextSavedMs;
      if (item.chart.dirtyOlderToMs === item.dirtyOlderToMs) item.chart.dirtyOlderToMs = Number.NEGATIVE_INFINITY;
    }
  }

  private evict(all: readonly MarketChart[]): void {
    let rows = all.reduce((sum, { chart }) => sum + chart.rows.length, 0);
    if (rows <= MOST_ROWS) return;
    const usedMs = ({ charts }: Market) => Math.max(...[...charts.values()].map((chart) => chart.usedMs));
    for (const market of [...this.markets.values()].sort((a, b) => usedMs(a) - usedMs(b))) {
      if (rows <= MOST_ROWS) return;
      if (this.kept && [...market.charts.values()].some((chart) => this.isDirty(chart))) continue;
      for (const chart of market.charts.values()) rows -= chart.rows.length;
      market.charts.clear();
      market.loaded = false;
    }
  }

  /** The bars that closed since this chart was last kept, the one still open, and any newly backfilled older bars. */
  private pending(coin: string, chart: Chart): PendingSave | null {
    const { interval, barMs, fromMs, savedMs, dirtyOlderToMs } = chart;
    const wholeToMs = chart.unsure ? Math.min(chart.wholeToMs, chart.readAtMs) : chart.wholeToMs;
    const hasForward = wholeToMs > savedMs;
    const hasOlder = dirtyOlderToMs > Number.NEGATIVE_INFINITY;
    if (!hasForward && !hasOlder) return null;
    const nextSavedMs = Math.max(savedMs, wholeToMs);
    const rows = chart.rows.filter((row) => {
      const within = (chart.unsure ? row.openMs + barMs : row.openMs) <= (chart.unsure ? wholeToMs : nextSavedMs);
      if (!within) return false;
      return (hasOlder && row.openMs < dirtyOlderToMs) || (hasForward && row.openMs + barMs > savedMs);
    });
    return {
      chart,
      kept: { coin, interval, fromMs, wholeToMs: nextSavedMs, rows },
      nextSavedMs,
      dirtyOlderToMs,
    };
  }

  private market(coin: string): Market {
    const known = this.markets.get(coin);
    if (known) return known;
    const market = {
      coin,
      charts: new Map(),
      heardSinceMs: null,
      own: [],
      recent: [],
      aheadAgainMs: Number.NEGATIVE_INFINITY,
      loaded: false,
    };
    this.markets.set(coin, market);
    return market;
  }

  /** What is held of a chart. One that stopped too long ago to be joined starts again. */
  private chart(market: Market, interval: string): Chart | null {
    const { coin, charts } = market;
    if (!market.loaded) {
      market.loaded = true;
      for (const kept of this.kept?.load(coin) ?? []) this.hold(charts, kept.interval, { ...kept, savedMs: kept.wholeToMs });
    }
    const held = charts.get(interval);
    if (!held || held.live || this.clock() - held.wholeToMs <= held.barMs * (OLDEST_BARS - MOST_BARS)) return held ?? null;
    charts.delete(interval);
    return null;
  }

  private hold(
    charts: Market['charts'],
    interval: string,
    from: Pick<Chart, 'fromMs' | 'wholeToMs' | 'savedMs'> & Pick<KeptChart, 'rows'>,
  ): Chart {
    const never = Number.NEGATIVE_INFINITY;
    const chart: Chart = {
      interval,
      barMs: intervalMsOf(interval),
      rows: [...from.rows],
      fromMs: from.fromMs,
      wholeToMs: from.wholeToMs,
      savedMs: from.savedMs,
      dirtyOlderToMs: never,
      live: false,
      unsure: false,
      readAtMs: never,
      answeredMs: never,
      usedMs: this.clock(),
      pagedMs: this.clock(),
    };
    charts.set(interval, chart);
    return chart;
  }

  private take(chart: Chart, trade: RealTrade): void {
    const counts = trade.timeMs > chart.answeredMs;
    if (!counts) chart.unsure = true;
    growBars(chart.rows, trade, { barMs: chart.barMs, openOf: openOf(chart), counts });
  }

  private async until(ask: CandleAsk, giveUpMs: number): Promise<readonly RealCandle[]> {
    // A long piece of a much traded market is read for whoever searches next, too.
    const staysHere = this.isSearched(ask.coin, ask.interval) && ask.endMs - ask.startMs >= DAY_MS;
    if (ask.turn === 'replay' && !staysHere) return this.replaySlice(ask, giveUpMs);
    const market = this.market(ask.coin);
    const { startMs } = ask;
    for (;;) {
      if (ask.signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
      const now = this.clock();
      const endMs = Math.min(ask.endMs, now);
      if (endMs < startMs) return [];
      const chart = this.chart(market, ask.interval);
      if (chart && ask.turn !== 'later') chart.usedMs = now;
      if (chart && startMs < chart.fromMs) chart.pagedMs = now;
      const job = this.missing(market, chart, { ...ask, endMs });
      if (job === null) return (chart?.rows ?? []).filter((row) => row.openMs >= startMs && row.openMs <= endMs);
      job.want(ask.turn);
      const detach = job.attach(ask.turn, ask.signal);
      try {
        await this.within(job.done, giveUpMs - now, ask.signal);
      } finally {
        detach();
      }
    }
  }

  /**
   * Targeted read for replay lookups: answers straight from any live or cached chart that already covers `[startMs, endMs]`,
   * otherwise fetches only that exact slice without triggering a multi-day contiguous chart backfill or disk save.
   */
  private async replaySlice(ask: CandleAsk, giveUpMs: number): Promise<readonly RealCandle[]> {
    if (ask.signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    const now = this.clock();
    const endMs = Math.min(ask.endMs, now);
    if (endMs < ask.startMs) return [];
    const market = this.market(ask.coin);
    const chart = this.chart(market, ask.interval);
    if (
      chart &&
      ask.startMs >= chart.fromMs &&
      (endMs <= chart.wholeToMs ||
        (chart.live && market.heardSinceMs !== null && chart.barMs <= LONGEST_LIVE_MS) ||
        ((market.heardSinceMs === null || chart.barMs > LONGEST_LIVE_MS) && now - chart.readAtMs < UNHEARD_FRESH_MS))
    ) {
      return chart.rows.filter((row) => row.openMs >= ask.startMs && row.openMs <= endMs);
    }
    const barMs = intervalMsOf(ask.interval);
    const oldestMs = now - barMs * OLDEST_BARS;
    const sliceStart = Math.max(ask.startMs, oldestMs);
    if (endMs < sliceStart) return [];
    const sliceKey = `${ask.coin} ${ask.interval}`;
    const cached = this.cachedReplaySlice(sliceKey, { fromMs: sliceStart, toMs: endMs, now });
    if (cached !== null) return cached.filter((row) => row.openMs >= ask.startMs && row.openMs <= endMs);
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    ask.signal?.addEventListener('abort', onAbort, { once: true });
    const asked = this.source.ask({ coin: ask.coin, interval: ask.interval, startMs: sliceStart, endMs }, 'replay', controller.signal);
    asked.answer.catch(() => {});
    const done = asked.answer.then(() => undefined);
    done.catch(() => {});
    try {
      await this.within(done, giveUpMs - now, ask.signal);
      const rows = await asked.answer;
      const doneNow = this.clock();
      // Cache strictly completed past bars only (never an in-progress current bar) without touching disk persistence.
      if (endMs < Math.floor(doneNow / barMs) * barMs) {
        this.rememberReplaySlice(sliceKey, { fetchedAtMs: doneNow, fromMs: sliceStart, toMs: endMs, rows });
      }
      return rows.filter((row) => row.openMs >= ask.startMs && row.openMs <= endMs);
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      ask.signal?.removeEventListener('abort', onAbort);
    }
  }

  private cachedReplaySlice(
    key: string,
    span: { readonly fromMs: number; readonly toMs: number; readonly now: number },
  ): readonly RealCandle[] | null {
    const entries = this.replaySlices.get(key);
    if (!entries) return null;
    const fresh = entries.filter((entry) => span.now - entry.fetchedAtMs < REPLAY_SLICE_TTL_MS);
    if (fresh.length === 0) {
      this.replaySlices.delete(key);
      return null;
    }
    if (fresh.length !== entries.length) this.replaySlices.set(key, fresh);
    for (let i = fresh.length - 1; i >= 0; i -= 1) {
      const entry = fresh[i];
      if (entry && entry.fromMs <= span.fromMs && entry.toMs >= span.toMs) return entry.rows;
    }
    return null;
  }

  private rememberReplaySlice(key: string, entry: ReplaySliceEntry): void {
    const prev = (this.replaySlices.get(key) ?? []).filter(
      (item) => entry.fetchedAtMs - item.fetchedAtMs < REPLAY_SLICE_TTL_MS && !(entry.fromMs <= item.fromMs && entry.toMs >= item.toMs),
    );
    prev.push(entry);
    const kept = prev.length > REPLAY_SLICE_PER_KEY ? prev.slice(prev.length - REPLAY_SLICE_PER_KEY) : prev;
    this.replaySlices.delete(key);
    this.replaySlices.set(key, kept);
    for (const oldest of this.replaySlices.keys()) {
      if (this.replaySlices.size <= REPLAY_SLICE_KEYS) break;
      this.replaySlices.delete(oldest);
    }
  }

  /** The read this chart still waits for, or null when it can be answered. */
  private missing(market: Market, chart: Chart | null, { interval, startMs, endMs }: CandleWindow): Job | null {
    const { coin, charts } = market;
    const key = `${coin} ${interval}`;
    const now = this.clock();
    const oldestMs = now - intervalMsOf(interval) * OLDEST_BARS;
    if (!chart)
      return this.job(key, async (read) => {
        const askedMs = this.clock();
        const rows = await read({ coin, interval, startMs: Math.max(startMs, oldestMs), endMs: askedMs });
        const nothing = { rows: [], fromMs: startMs, wholeToMs: startMs, savedMs: Number.NEGATIVE_INFINITY };
        this.put(market, this.hold(charts, interval, nothing), { rows, askedMs });
      });
    if (startMs < chart.fromMs)
      return this.job(backKey(coin, interval), async (read) => {
        const older =
          chart.fromMs <= oldestMs ? [] : await read({ coin, interval, startMs: Math.max(startMs, oldestMs), endMs: chart.fromMs - 1 });
        const prevFromMs = chart.fromMs;
        const firstOpenMs = chart.rows[0]?.openMs ?? prevFromMs;
        chart.rows = [...before(older, firstOpenMs), ...chart.rows];
        chart.fromMs = Math.min(chart.fromMs, startMs);
        chart.dirtyOlderToMs = Math.max(chart.dirtyOlderToMs, prevFromMs, firstOpenMs);
      });
    if (endMs <= chart.wholeToMs) return null;
    if (market.heardSinceMs === null || chart.barMs > LONGEST_LIVE_MS) {
      if (now - chart.readAtMs < UNHEARD_FRESH_MS) return null;
    } else if (chart.live) {
      if (chart.unsure && now - chart.readAtMs >= CHECKED_AFTER_MS) this.repair(market)?.want('later');
      return null;
    } else if (this.repairable(market, chart) && [...charts.values()].filter((one) => !one.live).length > 1) return this.repair(market);
    return this.job(key, async (read) => {
      const askedMs = this.clock();
      const sureMs = chart.rows.findLast((row) => row.openMs + chart.barMs <= chart.wholeToMs)?.openMs ?? chart.fromMs;
      const newest = await read({ coin, interval, startMs: sureMs, endMs: askedMs });
      this.put(market, chart, { rows: [...before(chart.rows, sureMs), ...newest], askedMs });
    });
  }

  /** Takes what was just read. Unless it is exact up to now, what was heard while it was on its way still has to come in. */
  private put(market: Market, chart: Chart, { rows, askedMs, exact = false }: Taken): void {
    chart.rows = rows;
    chart.live = market.heardSinceMs !== null && market.heardSinceMs <= askedMs && chart.barMs <= LONGEST_LIVE_MS;
    chart.unsure = false;
    chart.readAtMs = askedMs;
    chart.answeredMs = exact ? Number.NEGATIVE_INFINITY : this.clock();
    chart.wholeToMs = askedMs;
    if (chart.live && !exact) for (const { trade, atMs } of market.recent) if (atMs >= askedMs) this.take(chart, trade);
  }

  private repairable(market: Market, chart: Chart): boolean {
    if ((chart.live && !chart.unsure) || this.clock() - dayOf(chart.wholeToMs) >= REPAIR_REACH_MS) return false;
    if (chart.barMs <= DAY_MS) return true;
    // A longer bar is joined from the days, so they have to reach back to where it opened.
    const days = this.chart(market, '1d');
    const openMs = openOf(chart)(chart.wholeToMs);
    return days !== null && openMs !== null && days.fromMs <= openMs && (days.live || this.repairable(market, days));
  }

  /** Every timeframe of a market at once, from the minutes since the day began in which the first trade was missed. */
  private repair(market: Market): Job | null {
    const { coin } = market;
    const fromMs = Math.min(
      ...[...market.charts.values()].filter((chart) => this.repairable(market, chart)).map(({ wholeToMs }) => dayOf(wholeToMs)),
    );
    if (!Number.isFinite(fromMs)) return null;
    return this.job(`${coin} repair ${fromMs}`, async (read) => {
      const askedMs = this.clock();
      const listed = await read({ coin, interval: '1m', startMs: fromMs, endMs: askedMs });
      if (market.heardSinceMs === null || market.heardSinceMs > askedMs) return;
      // A minute that was heard from its first moment is exact: from there on the heard ones count, and nothing is on its way.
      const minuteMs = minuteOf(askedMs);
      const exact = market.heardSinceMs <= minuteMs;
      const minutes = exact ? [...before(listed, minuteMs), ...market.own.filter((row) => row.openMs >= minuteMs)] : listed;
      for (const chart of [...market.charts.values()].sort((a, b) => a.barMs - b.barMs)) {
        if (!this.repairable(market, chart) || dayOf(chart.wholeToMs) < fromMs) continue;
        const days = chart.barMs > DAY_MS ? this.chart(market, '1d') : null;
        const firstMs = chart.fromMs > fromMs ? (chart.rows[0]?.openMs ?? chart.fromMs) : fromMs;
        const startMs = days ? (openOf(chart)(chart.wholeToMs) ?? firstMs) : firstMs;
        const parts = (days?.rows ?? minutes).filter((row) => row.openMs >= startMs);
        const rows = [...before(chart.rows, startMs), ...joinBars(parts, chart.barMs, openOf(chart))];
        this.put(market, chart, { rows, askedMs, exact: exact || days !== null });
        if (days) chart.unsure = days.unsure;
      }
    });
  }

  /** The same read is made once, however many wait for it. One that failed a moment ago says so again. */
  private job(key: string, run: (read: Read) => Promise<void>): Job {
    const known = this.jobs.get(key);
    if (known) return known;
    const failed = this.failed.get(key);
    if (failed && this.clock() - failed.atMs < FAILED_MS) {
      const done = Promise.reject(failed.error);
      done.catch(() => {});
      return { done, want() {}, attach: () => () => {} };
    }
    let turn: ReadTurn = 'later';
    let asked: ReturnType<CandleSource['ask']> | null = null;
    const controller = new AbortController();
    let pinnedByLive = false;
    let replayWaiters = 0;
    const read: Read = (want) => {
      asked = this.source.ask(want, turn, pinnedByLive ? undefined : controller.signal);
      return asked.answer;
    };
    const work = async () => {
      try {
        // Whoever asks says first whose turn it is.
        await Promise.resolve();
        if (!pinnedByLive && turn === 'replay' && replayWaiters === 0) {
          throw new MarketReaderError('aborted', 'the read was cancelled');
        }
        await run(read);
        this.failed.delete(key);
      } catch (error) {
        if (!isBusy(error) && !isAborted(error)) this.failed.set(key, { atMs: this.clock(), error });
        throw error;
      } finally {
        this.jobs.delete(key);
      }
    };
    const done = work();
    done.catch(() => {});
    const want = (again: ReadTurn) => {
      if (again !== 'replay') pinnedByLive = true;
      if (asked) asked.want(again);
      else turn = again;
    };
    const attach = (waiterTurn: ReadTurn, signal?: AbortSignal): (() => void) => {
      if (waiterTurn !== 'replay') {
        pinnedByLive = true;
        return () => {};
      }
      replayWaiters += 1;
      let left = false;
      const onAbort = () => leave(true);
      const leave = (cancelled: boolean) => {
        if (left) return;
        left = true;
        signal?.removeEventListener('abort', onAbort);
        replayWaiters = Math.max(0, replayWaiters - 1);
        if (cancelled && !pinnedByLive && replayWaiters === 0) controller.abort();
      };
      if (signal?.aborted) leave(true);
      else signal?.addEventListener('abort', onAbort, { once: true });
      return () => leave(false);
    };
    const job = { done, want, attach };
    this.jobs.set(key, job);
    return job;
  }

  private async within(done: Promise<void>, ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    if (ms === Number.POSITIVE_INFINITY && !signal) return done;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let onAbort: (() => void) | undefined;
    const late = new Promise<never>((_, refuse) => {
      if (ms !== Number.POSITIVE_INFINITY) {
        const busy = () => refuse(new MarketReaderError('busy', 'this chart is on its way', this.source.waitMs()));
        timer = setTimeout(busy, Math.max(0, ms));
      }
      if (signal) {
        onAbort = () => refuse(new MarketReaderError('aborted', 'the read was cancelled'));
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    try {
      await Promise.race([done, late]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    }
  }

  private isSearched(coin: string, interval: string): boolean {
    return interval === SEARCH_INTERVAL && this.searched.has(coin);
  }

  /** Whatever a search would still have to read of the most traded markets stands in line behind everything somebody waits for. */
  private readForSearches(coins: readonly string[]): void {
    const now = this.clock();
    const startMs = minuteOf(now) - SEARCH_BARS * MINUTE_MS;
    for (const coin of coins.slice(0, SEARCH_MARKETS)) {
      const market = this.markets.get(coin);
      const chart = market?.charts.get(SEARCH_INTERVAL);
      if (!market || !chart?.live || chart.fromMs <= startMs || now < market.aheadAgainMs) continue;
      if (this.jobs.has(backKey(coin, SEARCH_INTERVAL))) continue;
      const job = this.missing(market, chart, { coin, interval: SEARCH_INTERVAL, startMs, endMs: now });
      job?.want('later');
      job?.done.catch((error: unknown) => {
        if (!isBusy(error)) market.aheadAgainMs = this.clock() + AHEAD_AGAIN_MS;
      });
    }
  }

  /** One read after another that nobody waits for, so that a person who steps through the markets finds every chart here. */
  private async readAhead(coins: readonly string[]): Promise<void> {
    for (const [at, coin] of coins.entries()) {
      const market = this.market(coin);
      for (const interval of at < AHEAD_MARKETS ? ['1d', ...AHEAD_INTERVALS] : ['1d']) {
        if (market.heardSinceMs === null || this.clock() < market.aheadAgainMs) break;
        if (this.chart(market, interval)?.live) continue;
        const barMs = intervalMsOf(interval);
        const endMs = this.clock();
        const startMs = (Math.floor(endMs / barMs) + 1 - (interval === '1d' ? AHEAD_DAYS : AHEAD_BARS)) * barMs;
        try {
          await this.until({ coin, interval, startMs, endMs, turn: 'later' }, Number.POSITIVE_INFINITY);
        } catch (error) {
          if (!isBusy(error)) market.aheadAgainMs = this.clock() + AHEAD_AGAIN_MS;
        }
      }
    }
  }
}
