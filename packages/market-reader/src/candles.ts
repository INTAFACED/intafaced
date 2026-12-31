import { compare, parseAmount } from '@intafaced/ledger-client/money';
import { DAY_MS, growBars, joinBars, openOfBars } from './bars.js';
import { intervalMsOf } from './door.js';
import { CANDLES_PER_READ } from './info.js';
import {
  isLookup,
  isUnseen,
  MarketReaderError,
  type KeptCandles,
  type KeptChart,
  type ReadTurn,
  type RealCandle,
  type RealTrade,
} from './types.js';

const MINUTE_MS = 60_000;
const HALF_HOUR_MS = 30 * MINUTE_MS;
const HOUR_MS = 2 * HALF_HOUR_MS;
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
/** Nobody waits for it, and it lets everybody go first. */
const AHEAD_WAITS_MS = 300_000;
/**
 * What a lookup read of the past stays in memory, so the next one asks only for what came since. It is read whole again after a day. Only what the
 * exchange itself answered is kept here: our own chart of a quiet market ends with its last trade, and a lookup would leave out the ten minutes after it.
 */
const REPLAY_SLICE_TTL_MS = DAY_MS;
/** External: for a few minutes the exchange may still list a minute as empty that had trades (seen on 26 Dec 2026). Those are asked for again. */
const SETTLED_MS = 15 * MINUTE_MS;
/** At most about 120 MB. */
const REPLAY_SLICE_KEYS = 120;
const REPLAY_SLICE_PER_KEY = 8;
/** Without live trades a chart is read again this often. */
const UNHEARD_FRESH_MS = 15_000;
const FAILED_MS = 2_000;
/** A trade made while a read was on its way may be missing from a volume: a chart somebody still looks at is then checked once. */
const CHECKED_AFTER_MS = 120_000;
/** Whatever is older than this has been heard, or the reader knows that it hears nothing. */
const HEARD_LATE_MS = 30_000;
const REPAIR_REACH_MS = 3 * DAY_MS;
/** What nobody looks at and may still lack a trade is read again after this long, well before a repair no longer reaches back to it. */
const UNSURE_LONGEST_MS = DAY_MS;
/** Of the charts kept before gaps were checked, one is read anew this often: a quarter of what nobody waits for may ask, so a start stays quick. */
const HEAL_EVERY_MS = 15_000;
const HEAL_AGAIN_MS = 600_000;
/** The whole unsettled window, the open minute and one more if the response crosses a minute. */
const OWN_MINUTES = SETTLED_MS / MINUTE_MS + 2;
const RECENT_MS = 30_000;
/**
 * The app reads at most 720 bars at once. A chart keeps only its newest once nobody has read further back lately. Our own services count
 * too: whoever asked for a long history and was told that it is on its way comes back for it minutes later.
 */
const MOST_BARS = 1_000;
const KEPT_BARS = 500;
const PAGED_BACK_MS = 600_000;
/**
 * About 200 MB. With less than all of the charts together (800,000 rows on 26 Dec 2026) markets were let go of and read again without end, and that
 * took all of what nobody waits for.
 */
const MOST_ROWS = 1_000_000;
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
 * a market, and six markets had somebody wait for the next minute's room. So those of the most traded markets are read before anybody searches.
 */
const SEARCH_MARKETS = 40;
const SEARCH_BARS = 4_800;
const SEARCH_SPARE_BARS = 30;
const SEARCH_READS_AT_ONCE = 4;
const SEARCH_STALE_MS = 6 * 60 * MINUTE_MS;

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
  /** Latest direct exchange snapshot without a live overlay or evidence that it was late. */
  snapshotMs: number;
  /** A trade may be missing from the newest bars: one of those was left out of the volume, or the exchange's list was late. */
  unsure: boolean;
  /** The list was late from here on, or may have been where nobody heard the trades. Null when it wasn't. */
  lateFromMs: number | null;
  usedMs: number;
  /** When somebody last asked for it. */
  lookedMs: number;
  pagedMs: number;
  savedMs: number;
  /** Upper bound (exclusive) of backfilled older bars not yet saved, or -Infinity when clean. */
  dirtyOlderToMs: number;
  /** It was kept before gaps were checked, so any of its bars may be a half one. Null once it was read anew, else when to try that. */
  healFromMs: number | null;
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
  /** How long its question to the exchange still stands in the line at least; 0 once it is out. */
  goesInMs(): number;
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
  /** With `toNow` the answer goes up to the moment the question went out: `sentMs`, null while it waits for its turn. */
  ask(
    want: CandleWindow & { readonly toNow?: true },
    turn: ReadTurn,
    signal?: AbortSignal,
  ): { readonly answer: Promise<RealCandle[]>; sentMs(): number | null; goesInMs?(): number; want(turn: ReadTurn): void };
  waitMs(): number;
}
interface Taken {
  readonly rows: RealCandle[];
  readonly askedMs: number;
  readonly exact?: boolean;
  readonly late?: boolean;
  /** The listed minutes alone can show whether the exchange had caught up through a gap in the stream. */
  readonly minutes?: readonly RealCandle[];
}
interface Read {
  (want: CandleWindow): Promise<RealCandle[]>;
  /** Everything since then, and up to when that is: a question can wait minutes for its turn, and what was traded meanwhile is in the answer. */
  toNow(want: Omit<CandleWindow, 'endMs'>): Promise<{ readonly rows: RealCandle[]; readonly askedMs: number }>;
}

const dayOf = (timeMs: number): number => Math.floor(timeMs / DAY_MS) * DAY_MS;
const minuteOf = (timeMs: number): number => Math.floor(timeMs / MINUTE_MS) * MINUTE_MS;
const before = (rows: readonly RealCandle[], openMs: number): RealCandle[] => rows.filter((row) => row.openMs < openMs);
/** The rows that opened in this time. A list asks this of forty charts at once, nearly always for nearly all of each. */
function between(rows: readonly RealCandle[], startMs: number, endMs: number): RealCandle[] {
  let from = 0;
  let to = rows.length;
  while (from < to && (rows[from]?.openMs ?? startMs) < startMs) from += 1;
  while (to > from && (rows[to - 1]?.openMs ?? endMs) > endMs) to -= 1;
  return rows.slice(from, to);
}
const isBusy = (error: unknown): boolean => error instanceof MarketReaderError && error.code === 'busy';
const isAborted = (error: unknown): boolean => error instanceof MarketReaderError && error.code === 'aborted';
const openOf = (chart: Chart) => openOfBars(chart.barMs, chart.rows[0]?.openMs);
/** Up to here a chart can be kept for good. */
const sureToOf = (chart: Chart): number =>
  chart.unsure ? Math.min(chart.wholeToMs, chart.lateFromMs ?? chart.readAtMs - HEARD_LATE_MS) : chart.wholeToMs;
const usesPastPage = (chart: Chart, startMs: number): boolean =>
  startMs < chart.fromMs || (chart.rows.length > KEPT_BARS && startMs < (chart.rows.at(-KEPT_BARS)?.openMs ?? chart.fromMs));
const volumeOf = (row: RealCandle | undefined) => parseAmount(row?.volume ?? '0');
/** The day from which a chart is read again. */
const againFromMs = (chart: Chart): number => dayOf(sureToOf(chart));
/** The minutes heard before the one in which a read was asked for. */
const heardBefore = (market: Market, askedMs: number): RealCandle[] => before(market.own, minuteOf(askedMs));

/**
 * What the exchange lists, with those of the newest bars that are held with more volume. Its list can be minutes late and then shows them empty, and
 * what was heard can lack a trade. Neither ever shows one too many, so of two versions of a bar the one with more volume lacks less.
 */
function fuller(
  listed: RealCandle[],
  held: readonly (readonly RealCandle[])[],
  { barMs, fromMs, askedMs }: Pick<Chart, 'barMs' | 'fromMs'> & Pick<Taken, 'askedMs'>,
): RealCandle[] {
  if (barMs > LONGEST_LIVE_MS) return listed;
  const lateMs = askedMs - SETTLED_MS;
  const bars = new Map(listed.filter((row) => row.openMs + barMs > lateMs).map((row) => [row.openMs, row]));
  let more = false;
  for (const row of held.flat()) {
    if (row.openMs + barMs <= lateMs || row.openMs < fromMs || row.openMs > askedMs) continue;
    if (compare(parseAmount(row.volume), parseAmount(bars.get(row.openMs)?.volume ?? '0')) <= 0) continue;
    bars.set(row.openMs, row);
    more = true;
  }
  if (!more) return listed;
  const newest = [...bars.values()].sort((a, b) => a.openMs - b.openMs);
  return joinBars(
    [...listed.filter((row) => row.openMs + barMs <= lateMs), ...newest],
    barMs,
    openOfBars(barMs, listed[0]?.openMs ?? newest[0]?.openMs),
  );
}

/**
 * From when on a read may lack trades that nobody heard, null when it can't. Nothing that was heard shows that the list is late there: a gap a few
 * minutes long came as empty minutes, was believed, and left a half bar for good. The list is up to date when it has a trade in each minute of the
 * gap and in a later one.
 */
function gapOf(heardSinceMs: number | null, heldToMs: number, { askedMs, minutes }: Pick<Taken, 'askedMs' | 'minutes'>): number | null {
  const fromMs = Math.max(askedMs - SETTLED_MS, heldToMs);
  const toMs = Math.min(askedMs, heardSinceMs ?? askedMs);
  if (fromMs >= toMs) return null;
  if (!minutes) return fromMs;
  const traded = new Set(minutes.filter((row) => row.openMs >= minuteOf(fromMs) && volumeOf(row) > 0n).map((row) => row.openMs));
  for (let openMs = minuteOf(fromMs); openMs <= toMs; openMs += MINUTE_MS) if (!traded.has(openMs)) return fromMs;
  return [...traded].some((openMs) => openMs > toMs) ? null : fromMs;
}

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
  private readonly searchReads = new Set<string>();
  private savedAtMs = Number.NEGATIVE_INFINITY;
  private healedAtMs = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly source: CandleSource,
    private readonly clock: () => number,
    private readonly kept: KeptCandles | null,
  ) {}

  /** Oldest first. */
  rows(ask: CandleAsk): Promise<readonly RealCandle[]> {
    const waits: Partial<Record<ReadTurn, number>> = {
      first: MONEY_WAITS_MS,
      owed: OWED_WAITS_MS,
      replay: REPLAY_WAITS_MS,
      ahead: AHEAD_WAITS_MS,
    };
    const budgetMs = waits[ask.turn] ?? PERSON_WAITS_MS;
    return this.until(ask, this.clock() + budgetMs);
  }

  /**
   * What is held of a chart after at most `patienceMs`, and until when it is whole. What it still misses then is read for the next time.
   * With nothing held it waits. Whoever can do without the last `goodForMs` gets it at once, and what it misses is read behind everything
   * somebody waits for: after a break in the live line, a list of twenty markets used up what the chart in front of a person needed.
   * Such a list waits only for a read that can be back within `patienceMs`: for one that stands in the line for longer it gets at once what it
   * would get then, and `busy` when nothing is held. The read goes on as if the list had waited.
   */
  async soFar(ask: CandleAsk, patienceMs = 0, goodForMs = 0): Promise<CandlesSoFar> {
    if (ask.signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
    const market = this.market(ask.coin);
    const { chart, job, endMs } = this.heldFor(market, ask);
    const isList = patienceMs > 0 && goodForMs > 0;
    if (!chart) {
      if (isLookup(ask.turn)) throw new MarketReaderError('busy', 'this chart is on its way', this.source.waitMs());
      const whole = this.rows(ask);
      if (isList) await this.inTime(market, ask, { whole, patienceMs });
      const rows = await whole;
      const loaded = market.charts.get(ask.interval) ?? null;
      return { rows, wholeToMs: this.confirmedTo(ask, loaded, endMs) };
    }
    // without the bar that was open then, nobody can tell a quiet time from one that wasn't kept
    const openMs = openOf(chart)(chart.wholeToMs) ?? chart.fromMs;
    const heldToMs = job === null ? endMs : (chart.rows.at(-1)?.openMs ?? 0) >= openMs ? chart.wholeToMs : openMs;
    const wholeToMs = this.confirmedTo(ask, chart, heldToMs);
    const goodEnough = endMs - wholeToMs <= goodForMs;
    if (job !== null && patienceMs > 0 && !goodEnough) {
      const later = this.afterJob(ask, job, patienceMs);
      if (!isList || !(await this.isTooLate(job, patienceMs))) return later;
      later.catch(() => {});
    }
    if (!isUnseen(ask.turn) && !isLookup(ask.turn)) chart.usedMs = chart.lookedMs = this.clock();
    job?.want(goodEnough ? 'later' : ask.turn);
    return { rows: between(chart.rows, ask.startMs, endMs), wholeToMs };
  }

  /** A scan uses the end of a line as proof of a close. A live chart can already show trades after a gap we still have to check. */
  private confirmedTo(ask: CandleAsk, chart: Chart | null, toMs: number): number {
    if (ask.turn !== 'lines' || !chart?.unsure) return toMs;
    // A direct snapshot can be used as of its read even while the last minutes are too recent to save permanently.
    // Live trades and inferred bars after a break cannot extend that snapshot.
    return Math.min(toMs, Math.max(chart.snapshotMs, sureToOf(chart)));
  }

  private async afterJob(ask: CandleAsk, job: Job, patienceMs: number): Promise<CandlesSoFar> {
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

  /** Waits for a chart of which nothing is held, and says `busy` as soon as it can't be here within `patienceMs`. */
  private async inTime(
    market: Market,
    ask: CandleAsk,
    { whole, patienceMs }: { readonly whole: Promise<unknown>; readonly patienceMs: number },
  ): Promise<void> {
    whole.catch(() => {});
    const key = `${ask.coin} ${ask.interval}`;
    const job = this.jobs.get(this.chart(market, ask.interval) ? `${key} back` : key);
    if (job && (await this.isTooLate(job, patienceMs)))
      throw new MarketReaderError('busy', 'this chart is on its way', this.source.waitMs());
    await this.within(
      whole.then(() => {}),
      patienceMs,
      ask.signal,
    );
  }

  private async isTooLate(job: Job, patienceMs: number): Promise<boolean> {
    // A new job asks the exchange a moment after it was made: once everybody has said whose turn it is.
    await Promise.resolve();
    return job.goesInMs() >= patienceMs;
  }

  /** The chart held for this, null when it doesn't reach back that far, and the read it still misses. */
  private heldFor(market: Market, ask: CandleAsk): { readonly chart: Chart | null; readonly job: Job | null; readonly endMs: number } {
    const endMs = Math.min(ask.endMs, this.clock());
    const chart = this.chart(market, ask.interval);
    if (!chart || ask.startMs < chart.fromMs) return { chart: null, job: null, endMs };
    if (usesPastPage(chart, ask.startMs)) chart.pagedMs = this.clock();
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
    if (this.clock() - this.savedAtMs >= SAVE_EVERY_MS) {
      this.flush({ charts: SAVE_CHARTS_PER_TICK, bars: SAVE_BARS_PER_TICK });
    }
    this.readForSearches(coins);
    this.heal(coins);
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
        if (chart.rows.length > MOST_BARS && now - chart.pagedMs >= PAGED_BACK_MS) {
          chart.rows = chart.rows.slice(-KEPT_BARS);
          chart.fromMs = chart.rows[0]?.openMs ?? chart.fromMs;
        }
        all.push({ coin, chart });
      }
    }
    return all;
  }

  private isDirty(chart: Chart): boolean {
    if (chart.dirtyOlderToMs > Number.NEGATIVE_INFINITY) return true;
    return sureToOf(chart) > chart.savedMs;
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
    // Restoring all timeframes can put us over the limit before the first round of repairs finishes. Reclaim the oldest
    // unused pages first. Dropping a whole market here throws away its queued repair and makes the same read start again.
    const now = this.clock();
    for (const { chart } of all
      .filter(({ chart }) => chart.rows.length > KEPT_BARS && now - chart.pagedMs >= PAGED_BACK_MS)
      .sort((a, b) => a.chart.usedMs - b.chart.usedMs)) {
      rows -= chart.rows.length - KEPT_BARS;
      chart.rows = chart.rows.slice(-KEPT_BARS);
      chart.fromMs = chart.rows[0]?.openMs ?? chart.fromMs;
      if (rows <= MOST_ROWS) return;
    }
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
    const wholeToMs = sureToOf(chart);
    const hasForward = wholeToMs > savedMs;
    const hasOlder = dirtyOlderToMs > Number.NEGATIVE_INFINITY;
    if (!hasForward && !hasOlder) return null;
    const nextSavedMs = Math.max(savedMs, wholeToMs);
    const rows = chart.rows.filter((row) => {
      // the newest ones of a chart that isn't sure go in for whoever looks right after a restart: `wholeToMs` says that they are read again
      if (!chart.unsure && row.openMs > nextSavedMs) return false;
      return (hasOlder && row.openMs < dirtyOlderToMs) || (hasForward && row.openMs + barMs > savedMs);
    });
    return {
      chart,
      kept: { coin, interval, fromMs, wholeToMs: nextSavedMs, rows, ...(chart.healFromMs === null ? {} : { doubted: true }) },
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
    if (!held || (held.live && !held.unsure) || this.clock() - sureToOf(held) <= held.barMs * (OLDEST_BARS - MOST_BARS))
      return held ?? null;
    charts.delete(interval);
    return null;
  }

  private hold(
    charts: Market['charts'],
    interval: string,
    from: Pick<Chart, 'fromMs' | 'wholeToMs' | 'savedMs'> & Pick<KeptChart, 'rows' | 'doubted'>,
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
      lateFromMs: null,
      readAtMs: never,
      answeredMs: never,
      snapshotMs: never,
      usedMs: this.clock(),
      lookedMs: never,
      pagedMs: from.savedMs === never ? this.clock() : never,
      healFromMs: from.doubted ? never : null,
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
    if (isLookup(ask.turn)) return this.replaySlice(ask, giveUpMs);
    const market = this.market(ask.coin);
    const { startMs } = ask;
    for (;;) {
      if (ask.signal?.aborted) throw new MarketReaderError('aborted', 'the read was cancelled');
      const now = this.clock();
      const endMs = Math.min(ask.endMs, now);
      if (endMs < startMs) return [];
      const chart = this.chart(market, ask.interval);
      if (chart && !isUnseen(ask.turn)) chart.usedMs = chart.lookedMs = now;
      if (chart && usesPastPage(chart, startMs)) chart.pagedMs = now;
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
    const barMs = intervalMsOf(ask.interval);
    const oldestMs = now - barMs * OLDEST_BARS;
    const sliceStart = Math.max(ask.startMs, oldestMs);
    const sliceKey = `${ask.coin} ${ask.interval}`;
    const inAsk = (row: RealCandle): boolean => row.openMs >= ask.startMs && row.openMs <= endMs;
    const held = this.cachedReplaySlice(sliceKey, sliceStart, now);
    if (held && held.toMs >= endMs) return held.rows.filter(inAsk);
    const market = this.market(ask.coin);
    const chart = this.chart(market, ask.interval);
    if (
      chart &&
      ask.startMs >= chart.fromMs &&
      (endMs <= chart.wholeToMs ||
        (chart.live && market.heardSinceMs !== null && chart.barMs <= LONGEST_LIVE_MS) ||
        ((market.heardSinceMs === null || chart.barMs > LONGEST_LIVE_MS) && now - chart.readAtMs < UNHEARD_FRESH_MS))
    ) {
      return chart.rows.filter(inAsk);
    }
    if (endMs < sliceStart) return [];
    const startMs = held ? held.toMs + 1 : sliceStart;
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    ask.signal?.addEventListener('abort', onAbort, { once: true });
    const asked = this.source.ask({ coin: ask.coin, interval: ask.interval, startMs, endMs }, ask.turn, controller.signal);
    asked.answer.catch(() => {});
    const done = asked.answer.then(() => undefined);
    done.catch(() => {});
    try {
      await this.within(done, giveUpMs - now, ask.signal);
      const rows = [...(held?.rows ?? []), ...(await asked.answer).filter((row) => row.openMs >= startMs)];
      // Cache strictly completed past bars only (never an in-progress current bar) without touching disk persistence.
      const toMs = Math.min(endMs, Math.floor((now - SETTLED_MS) / barMs) * barMs - 1);
      if (toMs >= startMs) {
        const past = { fetchedAtMs: held?.fetchedAtMs ?? now, fromMs: held?.fromMs ?? sliceStart, toMs };
        this.rememberReplaySlice(sliceKey, { ...past, rows: rows.filter((row) => row.openMs <= toMs) });
      }
      return rows.filter(inAsk);
    } catch (error) {
      controller.abort();
      throw error;
    } finally {
      ask.signal?.removeEventListener('abort', onAbort);
    }
  }

  /** What is kept from `fromMs` on, as far as it goes. */
  private cachedReplaySlice(key: string, fromMs: number, now: number): ReplaySliceEntry | null {
    const entries = this.replaySlices.get(key);
    if (!entries) return null;
    const fresh = entries.filter((entry) => now - entry.fetchedAtMs < REPLAY_SLICE_TTL_MS);
    // Whatever was used last is let go of last.
    this.replaySlices.delete(key);
    if (fresh.length === 0) return null;
    this.replaySlices.set(key, fresh);
    const reaching = fresh.filter((entry) => entry.fromMs <= fromMs && entry.toMs >= fromMs);
    return reaching.reduce<ReplaySliceEntry | null>((best, entry) => (best && best.toMs >= entry.toMs ? best : entry), null);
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
  private missing(market: Market, chart: Chart | null, { interval, startMs, endMs, turn }: CandleAsk): Job | null {
    const { coin, charts } = market;
    const key = `${coin} ${interval}`;
    const now = this.clock();
    const oldestMs = now - intervalMsOf(interval) * OLDEST_BARS;
    if (!chart)
      return this.job(key, async (read) => {
        const { rows, askedMs } = await read.toNow({ coin, interval, startMs: Math.max(startMs, oldestMs) });
        const nothing = { rows: [], fromMs: startMs, wholeToMs: startMs, savedMs: Number.NEGATIVE_INFINITY };
        this.put(market, this.hold(charts, interval, nothing), { rows, askedMs });
      });
    if (startMs < chart.fromMs)
      return this.job(`${key} back`, async (read) => {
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
      // A missing Bitcoin close holds up every comparison. Recheck it on the short cadence,
      // within the same scan budget, without advancing the cutoff until the answer proves the gap.
      const benchmark = turn === 'lines' && market.coin === 'BTC' && sureToOf(chart) < Math.floor(now / HOUR_MS) * HOUR_MS;
      if (chart.unsure && now - chart.readAtMs >= (chart.lateFromMs === null || benchmark ? CHECKED_AFTER_MS : SETTLED_MS))
        (this.repairable(market, chart) ? this.repair(market) : this.reread(market, chart))?.want(turn === 'lines' ? 'lines' : 'later');
      return null;
    } else if (this.repairable(market, chart) && [...charts.values()].filter((one) => !one.live).length > 1) return this.repair(market);
    return this.reread(market, chart);
  }

  /** One chart alone, from its last bar that is surely whole. */
  private reread(market: Market, chart: Chart): Job {
    const { coin } = market;
    const { interval } = chart;
    return this.job(`${coin} ${interval}`, async (read) => {
      const sureMs = chart.rows.findLast((row) => row.openMs + chart.barMs <= sureToOf(chart))?.openMs ?? chart.fromMs;
      const { rows: newest, askedMs } = await read.toNow({ coin, interval, startMs: sureMs });
      this.put(market, chart, { rows: [...before(chart.rows, sureMs), ...newest], askedMs });
    });
  }

  /** Takes what was just read. Unless it is exact up to now, what was heard while it was on its way still has to come in. */
  private put(market: Market, chart: Chart, { rows, askedMs, exact = false, late = false, minutes }: Taken): void {
    const { barMs, fromMs } = chart;
    const heard = joinBars(heardBefore(market, askedMs), barMs, openOf(chart));
    const whole = fuller(rows, [chart.rows, heard], { barMs, fromMs, askedMs });
    const isLate = late || whole !== rows;
    const isHeard = barMs <= LONGEST_LIVE_MS;
    const gapFromMs = gapOf(isHeard ? market.heardSinceMs : null, sureToOf(chart), minutes ? { askedMs, minutes } : { askedMs });
    chart.rows = whole;
    chart.live = market.heardSinceMs !== null && market.heardSinceMs <= askedMs && chart.barMs <= LONGEST_LIVE_MS;
    chart.snapshotMs = !chart.live && !isLate && !minutes ? askedMs : Number.NEGATIVE_INFINITY;
    chart.unsure = isLate || gapFromMs !== null;
    chart.lateFromMs = isLate ? askedMs - SETTLED_MS : gapFromMs;
    chart.readAtMs = askedMs;
    chart.answeredMs = exact ? Number.NEGATIVE_INFINITY : this.clock();
    chart.wholeToMs = askedMs;
    if (chart.live && !exact) for (const { trade, atMs } of market.recent) if (atMs >= askedMs) this.take(chart, trade);
  }

  private repairable(market: Market, chart: Chart): boolean {
    if ((chart.live && !chart.unsure) || this.clock() - againFromMs(chart) >= REPAIR_REACH_MS) return false;
    if (chart.barMs <= DAY_MS) return true;
    // A longer bar is joined from the days, so they have to reach back to where it opened.
    const days = this.chart(market, '1d');
    const openMs = openOf(chart)(againFromMs(chart));
    return days !== null && openMs !== null && days.fromMs <= openMs && (days.live || this.repairable(market, days));
  }

  /**
   * The last half hour before which nothing is missing from any chart that lacks trades, when the half hours held of this market reach back to where
   * the open bar of each began. They are all that is known of the day until then, so nothing before it has to be read again. Null when they don't.
   */
  private sureHalfHour(market: Market, broken: readonly Chart[]): { readonly fromMs: number; readonly halves: Chart } | null {
    const halves = market.charts.get('30m');
    const fromMs = Math.floor(Math.min(...broken.map(sureToOf)) / HALF_HOUR_MS) * HALF_HOUR_MS;
    if (!halves || halves.healFromMs !== null || sureToOf(halves) < fromMs) return null;
    return broken.every((chart) => this.fromHalves(chart, halves, fromMs) !== null) ? { fromMs, halves } : null;
  }

  /** From when on a chart of up to a day is joined again from the half hours before `fromMs` and the minutes after it. Null when they can't make it. */
  private fromHalves(chart: Chart, halves: Chart, fromMs: number): number | null {
    if (sureToOf(chart) < fromMs) return null;
    if (chart.barMs > DAY_MS) return fromMs;
    const openMs = openOf(chart)(fromMs) ?? fromMs;
    const startMs = chart.fromMs > openMs ? chart.rows[0]?.openMs : openMs;
    return startMs !== undefined && startMs >= halves.fromMs ? startMs : null;
  }

  /**
   * Every timeframe of a market at once, from the minutes since the half hour in which the first trade was missed: one question of the smallest weight,
   * however late in the day. Where the half hours before it aren't held, from the minutes since that day began.
   */
  private repair(market: Market): Job | null {
    const { coin } = market;
    const broken = [...market.charts.values()].filter((chart) => this.repairable(market, chart));
    if (broken.length === 0) return null;
    const half = this.sureHalfHour(market, broken);
    const fromMs = half?.fromMs ?? Math.min(...broken.map(againFromMs));
    return this.job(`${coin} repair ${fromMs}`, async (read) => {
      const { rows: listed, askedMs } = await read.toNow({ coin, interval: '1m', startMs: fromMs });
      if (market.heardSinceMs === null || market.heardSinceMs > askedMs) return;
      // A minute that was heard from its first moment is exact: from there on the heard ones count, and nothing is on its way.
      const minuteMs = minuteOf(askedMs);
      const exact = market.heardSinceMs <= minuteMs;
      // A minute heard from its very start can fill a delayed list. Only the list itself can prove
      // what happened across a break. Keep checking if a partially heard minute or another chart adds volume.
      const held = before(market.charts.get('1m')?.rows ?? [], minuteMs);
      const heard = heardBefore(market, askedMs);
      const since = market.heardSinceMs;
      const range = { barMs: MINUTE_MS, fromMs, askedMs };
      const complete =
        minuteOf(this.clock()) <= minuteMs + MINUTE_MS ? fuller(listed, [heard.filter((row) => row.openMs >= since)], range) : listed;
      const known = fuller(complete, [held, heard], range);
      const late = known !== complete;
      const minutes = exact ? [...before(known, minuteMs), ...market.own.filter((row) => row.openMs >= minuteMs)] : known;
      const sinceDay = half ? [...before(half.halves.rows, fromMs), ...minutes] : minutes;
      const startOf = (chart: Chart): number | null => {
        if (half) return this.fromHalves(chart, half.halves, fromMs);
        if (againFromMs(chart) < fromMs) return null;
        return chart.fromMs > fromMs ? (chart.rows[0]?.openMs ?? chart.fromMs) : fromMs;
      };
      for (const chart of [...market.charts.values()].sort((a, b) => a.barMs - b.barMs)) {
        const firstMs = this.repairable(market, chart) ? startOf(chart) : null;
        if (firstMs === null) continue;
        const days = chart.barMs > DAY_MS ? this.chart(market, '1d') : null;
        const startMs = days ? (openOf(chart)(againFromMs(chart)) ?? firstMs) : firstMs;
        const parts = (days?.rows ?? (chart.barMs < HALF_HOUR_MS ? minutes : sinceDay)).filter((row) => row.openMs >= startMs);
        const rows = [...before(chart.rows, startMs), ...joinBars(parts, chart.barMs, openOf(chart))];
        this.put(market, chart, { rows, askedMs, exact: exact || days !== null, late, minutes: listed });
        if (days) chart.unsure = days.unsure;
        if (days) chart.lateFromMs = days.lateFromMs;
      }
    });
  }

  /**
   * Reads one chart anew that was kept before gaps were checked, the one somebody looked at last first, then those of the most traded market: one
   * whose stream was confirmed late isn't last for it. A market without a place in `coins` comes after those that have one. What is right comes back
   * the same, and it is kept as checked, so this happens once.
   */
  private heal(coins: readonly string[]): void {
    const now = this.clock();
    if (now - this.healedAtMs < HEAL_EVERY_MS) return;
    const places = new Map(coins.map((coin, at) => [coin, at]));
    let next: { readonly market: Market; readonly chart: Chart; readonly place: number } | null = null;
    for (const market of this.markets.values()) {
      if (market.heardSinceMs === null) continue;
      const place = places.get(market.coin) ?? coins.length;
      for (const chart of market.charts.values()) {
        if (chart.healFromMs === null || now < chart.healFromMs || (!chart.live && chart.barMs <= LONGEST_LIVE_MS)) continue;
        // the newest longer bar is joined from the days, so those come first
        if (chart.barMs > DAY_MS && (market.charts.get('1d')?.healFromMs ?? null) !== null) continue;
        const { lookedMs } = chart;
        if (next === null || lookedMs > next.chart.lookedMs || (lookedMs === next.chart.lookedMs && place < next.place))
          next = { market, chart, place };
      }
    }
    if (next === null) return;
    const { market, chart } = next;
    const { coin } = market;
    const { interval, barMs } = chart;
    this.healedAtMs = now;
    chart.healFromMs = now + HEAL_AGAIN_MS;
    const startMs = Math.max(chart.fromMs, now - barMs * OLDEST_BARS);
    this.job(`${coin} ${interval} heal`, async (read) => {
      const { rows, askedMs } = await read.toNow({ coin, interval, startMs });
      if (rows.length > 0) this.healWith(chart, startMs, { rows, askedMs });
    }).want('later');
  }

  /** Every bar that closed long enough ago is as the exchange lists it. Of a newer one the version with more volume lacks less. */
  private healWith(chart: Chart, startMs: number, { rows: listed, askedMs }: Taken): void {
    const held = new Map(chart.rows.map((row) => [row.openMs, row]));
    const lastMs = listed.at(-1)?.openMs ?? startMs;
    let lacked = false;
    const healed = listed.map((row) => {
      if (row.openMs + chart.barMs <= askedMs - SETTLED_MS) return row;
      const known = held.get(row.openMs);
      if (known && compare(volumeOf(row), volumeOf(known)) <= 0) return known;
      lacked = true;
      return row;
    });
    chart.rows = [...before(chart.rows, startMs), ...healed, ...chart.rows.filter((row) => row.openMs > lastMs)].filter(
      (row) => row.openMs >= chart.fromMs,
    );
    if (lacked && !chart.unsure) {
      // what was traded while the answer was on its way may not be in it
      chart.unsure = true;
      chart.snapshotMs = Number.NEGATIVE_INFINITY;
      chart.lateFromMs = null;
      chart.readAtMs = askedMs;
    }
    chart.dirtyOlderToMs = Math.max(chart.dirtyOlderToMs, askedMs);
    chart.healFromMs = null;
  }

  /** The same read is made once, however many wait for it. One that failed a moment ago says so again. */
  private job(key: string, run: (read: Read) => Promise<void>): Job {
    const known = this.jobs.get(key);
    if (known) return known;
    const failed = this.failed.get(key);
    if (failed && this.clock() - failed.atMs < FAILED_MS) {
      const done = Promise.reject(failed.error);
      done.catch(() => {});
      return { done, want() {}, goesInMs: () => 0, attach: () => () => {} };
    }
    let turn: ReadTurn = 'later';
    let asked: ReturnType<CandleSource['ask']> | null = null;
    const controller = new AbortController();
    let pinnedByLive = false;
    let replayWaiters = 0;
    const ask = (want: Parameters<CandleSource['ask']>[0]) =>
      (asked = this.source.ask(want, turn, pinnedByLive ? undefined : controller.signal));
    const read: Read = Object.assign((want: CandleWindow) => ask(want).answer, {
      toNow: async (want: Omit<CandleWindow, 'endMs'>) => {
        const askedMs = this.clock();
        const one = ask({ ...want, endMs: askedMs, toNow: true });
        const rows = await one.answer;
        return { rows, askedMs: one.sentMs() ?? askedMs };
      },
    });
    const work = async () => {
      try {
        // Whoever asks says first whose turn it is.
        await Promise.resolve();
        if (!pinnedByLive && isLookup(turn) && replayWaiters === 0) {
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
      if (!isLookup(again)) pinnedByLive = true;
      if (asked) asked.want(again);
      // what nobody looks at never takes back that somebody waits for it
      else if (again !== 'later' && (again !== 'lines' || turn === 'later')) turn = again;
    };
    const attach = (waiterTurn: ReadTurn, signal?: AbortSignal): (() => void) => {
      if (!isLookup(waiterTurn)) {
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
    const job = { done, want, attach, goesInMs: () => asked?.goesInMs?.() ?? 0 };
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

  /** Behind everything somebody waits for. */
  private readForSearches(coins: readonly string[]): void {
    const now = this.clock();
    const thisMinute = minuteOf(now);
    for (const coin of coins.slice(0, SEARCH_MARKETS)) {
      if (this.searchReads.size >= SEARCH_READS_AT_ONCE) return;
      const market = this.market(coin);
      if (market.heardSinceMs === null || now < market.aheadAgainMs || this.searchReads.has(coin)) continue;
      const held = this.cachedReplaySlice(`${coin} 1m`, thisMinute - SEARCH_BARS * MINUTE_MS, now);
      if (held && now - held.toMs < SEARCH_STALE_MS) continue;
      const startMs = thisMinute - (SEARCH_BARS + SEARCH_SPARE_BARS) * MINUTE_MS;
      this.searchReads.add(coin);
      void this.replaySlice({ coin, interval: '1m', startMs, endMs: thisMinute - 1, turn: 'later' }, Number.POSITIVE_INFINITY)
        .catch(() => {
          market.aheadAgainMs = this.clock() + AHEAD_AGAIN_MS;
        })
        .finally(() => this.searchReads.delete(coin));
    }
  }

  /** One read after another that nobody waits for, so that a person who steps through the markets finds every chart here. */
  private async readAhead(coins: readonly string[]): Promise<void> {
    for (const [at, coin] of coins.entries()) {
      const market = this.market(coin);
      for (const interval of at < AHEAD_MARKETS ? ['1d', ...AHEAD_INTERVALS] : ['1d']) {
        if (market.heardSinceMs === null || this.clock() < market.aheadAgainMs) break;
        const chart = this.chart(market, interval);
        if (chart?.live && this.clock() - sureToOf(chart) < UNSURE_LONGEST_MS) continue;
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
