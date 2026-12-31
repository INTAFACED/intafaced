import type { Sql } from 'postgres';
import { z } from 'zod';
import { rsi } from '@intafaced/conditions';
import {
  DAY_LINE_STEP_MS,
  dayLineSchema,
  encodeCompactDayLine,
  type CompactDayLine,
  type DayLine,
  type DayLines,
  type DayLineStep,
} from '@intafaced/contracts/trade-day-lines-procedures';
import {
  encodeCompactMarketCloses,
  marketDaysSchema,
  type CompactMarketDays,
  type EveryMarketsDays,
  type MarketDays,
} from '@intafaced/contracts/trade-market-days-procedures';
import { hourlyRsiSchema, type EveryHourlyRsi, type HourlyRsi } from '@intafaced/contracts/trade-hourly-rsi-procedures';
import type { VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueDoor } from './user-venue-door.js';

const HOURS = 25;
const HOUR_MS = 60 * 60_000;
/** What one candle of a line holds. */
const SLICE_MS = HOUR_MS / 2;
const DAY_MS = 24 * HOUR_MS;
/** The hour a week ago is in the same read, and a hole of two hours there still leaves a price. */
const WEEK_HOURS = 7 * 24 + 3;
/** Ninety days ago, and the day before it, in which that moment may lie. */
const KEPT_DAYS = 92;
/** External: bitcoin was first traded on Hyperliquid on 26 February 2023. No market there has a day before this. */
const FIRST_DAY_MS = Date.UTC(2023, 0, 1);
/** A market that began today has no day yet, and one the exchange didn't answer for waits its turn. */
const RETRY_DAYS_MS = 5 * 60_000;
const LISTED_TTL_MS = 60_000;
const RETRY_MS = 30_000;
/** How often a line is read again, in minutes. Each goes into half an hour: when a new candle begins, every line has its turn. */
const ROUNDS = [5, 10, 15, 30] as const;
/** What people look at comes round sooner than the rest: so many of the most traded, and what somebody opened or needed for their own line. */
const MOST_TRADED = 40;
const LOOKED_AT_FOR_MS = HOUR_MS;
/** A line older than this is no longer the last day, so nothing is shown until it is read again. */
const SHOWN_FOR_MS = 2 * HOUR_MS;
/** Who asks for half hours leaves the time since the last read open. So a line stays, also when a busy exchange lets us read each market only seldom. */
const HALVES_SHOWN_FOR_MS = 12 * HOUR_MS;
/** A market that didn't trade in the last hour before a close is worth what it last traded at, at most this many hours earlier. */
const QUIET_BEFORE_CLOSE_HOURS = 24;
/** After a close every stock is read again within minutes. Until its turn, its change still counts from the close before, and says so. */
const CLOSE_BEFORE_STANDS_MS = HOUR_MS;

type SinceClose = NonNullable<VenueTickerRow['sinceClose']>;
const pastSchema = marketDaysSchema.omit({ weekAgo: true });
type Past = z.infer<typeof pastSchema>;
/** A market's line, its price at the last close of its home exchange where its change counts from that, its price a week ago, its hourly RSI and its days here. */
type KeptLine = DayLine & {
  readonly atClose?: SinceClose;
  readonly weekAgo?: MarketDays['weekAgo'];
  readonly hourly?: HourlyRsi;
  readonly here?: Past;
};
const keptLineSchema = dayLineSchema.extend({
  atClose: z.object({ at: z.string(), price: z.string().nullable() }).optional(),
  weekAgo: marketDaysSchema.shape.weekAgo.optional(),
  hourly: hourlyRsiSchema.optional(),
  here: pastSchema.optional(),
});

export interface DayLineStore {
  all(venueId: string): Promise<ReadonlyMap<string, KeptLine>>;
  save(venueId: string, symbol: string, line: KeptLine): Promise<void>;
}

const Row = z.object({ symbol: z.string(), line: z.unknown() });

export class SqlDayLineStore implements DayLineStore {
  constructor(private readonly sql: Sql) {}

  async all(venueId: string) {
    const rows = Row.array().parse(await this.sql`SELECT symbol, line FROM trade.venue_day_lines WHERE venue_id = ${venueId}`);
    const kept = new Map<string, KeptLine>();
    for (const row of rows) {
      const line = keptLineSchema.safeParse(row.line);
      if (line.success) kept.set(row.symbol, line.data);
    }
    return kept;
  }

  async save(venueId: string, symbol: string, line: KeptLine) {
    await this.sql`
      INSERT INTO trade.venue_day_lines (venue_id, symbol, line, read_at)
      VALUES (${venueId}, ${symbol}, ${this.sql.json(line)}, ${line.readAt})
      ON CONFLICT (venue_id, symbol) DO UPDATE SET line = EXCLUDED.line, read_at = EXCLUDED.read_at`;
  }
}

/** `null` when blank: no lines are kept, and the app reads each market's candles itself. */
export function parseDayLinesPace(raw: string): number | null {
  const text = raw.trim();
  if (text === '') return null;
  const pace = /^\d{1,6}$/.test(text) ? Number(text) : 0;
  if (pace < 1_000) throw new Error(`TRADE_VENUE_DAY_LINES_PACE_MS is a whole number of at least 1000, got ${JSON.stringify(raw)}`);
  return pace;
}

export interface DayLinesReader {
  /** Hours unless half hours are asked for. */
  answer(every?: DayLineStep, opts?: { readonly compact?: boolean }): Promise<DayLines>;
  /** The last three months of every market. */
  days(opts?: { readonly compact?: boolean }): Promise<EveryMarketsDays>;
  /** The RSI of every market's last closed hour. */
  hourlyRsi(): Promise<EveryHourlyRsi>;
  /** What a market's change since its home exchange's last close counts from. Null where no prices are kept, so it stays a day's change. */
  sinceClose(venueId: string, symbol: string, closedAt: Date): SinceClose | null;
}

export const NO_DAY_LINES: DayLinesReader = {
  answer: async () => ({ kept: false, lines: {} }),
  days: async () => ({ kept: false, markets: {} }),
  hourlyRsi: async () => ({ kept: false, markets: {} }),
  sinceClose: () => null,
};

type Door = Pick<UserVenueDoor, 'venue' | 'markets' | 'publicTickers' | 'marketCandles' | 'lookedAt'>;
type Candle = Awaited<ReturnType<Door['marketCandles']>>['value'][number];
/** The markets, the most traded first, and when the home exchange of each last closed. */
type Listed = {
  readonly at: number;
  readonly symbols: readonly string[];
  readonly symbolSet: ReadonlySet<string>;
  readonly closedAt: ReadonlyMap<string, Date>;
};

interface CachedAnswer<T> {
  readonly generation: number;
  readonly builtAtMs: number;
  readonly validUntilMs: number;
  readonly value: T;
}

interface CompactHalfHoursPayload {
  readonly lines: Readonly<Record<string, DayLine>>;
  readonly compact: Readonly<Record<string, CompactDayLine>>;
}

type Slice = { -readonly [K in keyof Candle]: K extends 'openAt' ? number : Candle[K] };

/** What a line was made of. A place that isn't in every list holds no candle. */
const slicesOf = (line: DayLine): Slice[] =>
  line.openAt.flatMap((openAt, i) => {
    const [open, high, low, close, volume] = [line.open[i], line.high[i], line.low[i], line.close[i], line.volume[i]];
    if (open === undefined || high === undefined || low === undefined || close === undefined || volume === undefined) return [];
    return {
      openAt: Date.parse(openAt),
      openPrice: parseAmount(open),
      highPrice: parseAmount(high),
      lowPrice: parseAmount(low),
      closePrice: parseAmount(close),
      baseVolume: parseAmount(volume),
    };
  });

function lineOf(readAt: string, slices: readonly Slice[]): DayLine {
  return {
    readAt,
    openAt: slices.map((c) => new Date(c.openAt).toISOString()),
    open: slices.map((c) => formatAmount(c.openPrice)),
    high: slices.map((c) => formatAmount(c.highPrice)),
    low: slices.map((c) => formatAmount(c.lowPrice)),
    close: slices.map((c) => formatAmount(c.closePrice)),
    volume: slices.map((c) => formatAmount(c.baseVolume)),
  };
}

const readAts = new WeakMap<DayLine, number>();
function readAtMsOf(line: DayLine): number {
  const cached = readAts.get(line);
  if (cached !== undefined) return cached;
  const ms = Date.parse(line.readAt);
  readAts.set(line, ms);
  return ms;
}

const plainLines = new WeakMap<KeptLine, DayLine>();
function plainLineOf(kept: KeptLine): DayLine {
  const made = plainLines.get(kept);
  if (made) return made;
  const { atClose: _, weekAgo: _week, hourly: _hourly, here: _here, ...line } = kept;
  Object.freeze(line);
  plainLines.set(kept, line);
  return line;
}

const hours = new WeakMap<DayLine, DayLine>();
const compactHalfHours = new WeakMap<DayLine, CompactDayLine | null>();
const compactPastCloses = new WeakMap<Past, { readonly scale: number; readonly close: string } | null>();

function compactHalfHourOf(line: DayLine): CompactDayLine | null {
  const hit = compactHalfHours.get(line);
  if (hit !== undefined) return hit;
  const encoded = encodeCompactDayLine(line, DAY_LINE_STEP_MS['30m']);
  if (encoded !== null) Object.freeze(encoded);
  compactHalfHours.set(line, encoded);
  return encoded;
}

function compactClosesOf(past: Past): { readonly scale: number; readonly close: string } | null {
  const hit = compactPastCloses.get(past);
  if (hit !== undefined) return hit;
  const encoded = encodeCompactMarketCloses(past.close);
  if (encoded !== null) Object.freeze(encoded);
  compactPastCloses.set(past, encoded);
  return encoded;
}

/** The same line by the hour, for the screens that count on 24 candles a day. An hour that began before the line did is left out. */
function hourly(line: DayLine): DayLine {
  const made = hours.get(line);
  if (made) return made;
  const oldest = readAtMsOf(line) - HOURS * HOUR_MS;
  const all: Slice[] = [];
  for (const slice of slicesOf(line)) {
    const openAt = Math.floor(slice.openAt / HOUR_MS) * HOUR_MS;
    const last = all.at(-1);
    if (last?.openAt !== openAt) {
      if (openAt > oldest) all.push({ ...slice, openAt });
      continue;
    }
    if (slice.highPrice > last.highPrice) last.highPrice = slice.highPrice;
    if (slice.lowPrice < last.lowPrice) last.lowPrice = slice.lowPrice;
    last.closePrice = slice.closePrice;
    last.baseVolume += slice.baseVolume;
  }
  const out = lineOf(line.readAt, all);
  Object.freeze(out);
  hours.set(line, out);
  return out;
}

/** What it cost a week before `now`: the close of the half hour that ended then, or of one shortly before when nobody traded in it. */
export function weekAgoOf(slices: readonly Candle[], now: number): MarketDays['weekAgo'] {
  const then = now - 7 * DAY_MS;
  const last = slices.findLast((c) => c.openAt.getTime() + SLICE_MS <= then);
  if (!last || then - last.openAt.getTime() >= 4 * HOUR_MS) return null;
  return { at: new Date(last.openAt.getTime() + SLICE_MS).toISOString(), price: formatAmount(last.closePrice) };
}

const RSI_LENGTH = 14;
/**
 * RSI 14 of the last closed hour, from every hour of the week that was read: with a day of them alone it lies up to fifteen points beside the chart's.
 * Only a candle of the hour after it proves that an hour is over.
 */
export function hourlyRsiOf(slices: readonly Candle[], now: number): HourlyRsi | undefined {
  const end = Math.floor(now / HOUR_MS) * HOUR_MS;
  if (!slices.some((c) => c.openAt.getTime() >= end)) return undefined;
  const closes = new Map<number, number>();
  for (const c of slices)
    if (c.openAt.getTime() < end) closes.set(Math.floor(c.openAt.getTime() / HOUR_MS), Number(formatAmount(c.closePrice)));
  if (closes.size <= RSI_LENGTH || !closes.has(end / HOUR_MS - 1)) return undefined;
  const value = rsi(Float64Array.from(closes.values()), RSI_LENGTH).at(-1);
  if (value === undefined || !Number.isFinite(value)) return undefined;
  // Wilder's divisions can put an exact 40 one binary step below the cut.
  return { closedAt: new Date(end).toISOString(), rsi: Number(value.toFixed(12)) };
}

/**
 * Joins the days that are over to what was known of the days before them. A day in which nobody traded has no price.
 * External: the exchange fills in prices from before a market traded there, back to 2020 for bitcoin, with no volume: those aren't its days.
 */
export function pastOf(known: Past | undefined, days: readonly Candle[], now: number): Past | undefined {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const ended = days.filter((c) => c.openAt.getTime() < today);
  const since = known?.since ?? ended.find((c) => c.baseVolume > 0n)?.openAt.toISOString();
  if (since === undefined) return undefined;
  const over = ended.filter((c) => c.openAt.getTime() >= Date.parse(since));
  const top = over.reduce<Past['top'] | undefined>(
    (best, c) => (best && parseAmount(best.price) >= c.highPrice ? best : { at: c.openAt.toISOString(), price: formatAmount(c.highPrice) }),
    known?.top,
  );
  if (top === undefined) return undefined;
  const closes = new Map(known?.close.map((close, i) => [Date.parse(known.firstDay) + i * DAY_MS, close]));
  for (const c of over) closes.set(c.openAt.getTime(), formatAmount(c.closePrice));
  const from = Math.max(today - KEPT_DAYS * DAY_MS, Math.floor(Date.parse(since) / DAY_MS) * DAY_MS);
  const close: Past['close'] = [];
  for (let day = from; day < today; day += DAY_MS) close.push(closes.get(day) ?? null);
  return { firstDay: new Date(from).toISOString(), close, since, top };
}

/**
 * Keeps every listed market's last day in candles of half an hour, so one read draws every small chart.
 *
 * External: The candle read of a coin costs about 26 of the 1,200 units a minute Hyperliquid's test network allows
 * the whole box, and the watches that guard a person's position draw on the same background share. So this reads one market
 * a pace: those never read first, the most traded of them first, then those whose home exchange has closed since, then the one
 * that is longest overdue, and nothing while every line is fresh. The price at that close comes from the same read, which reaches
 * back to it. A fast pace makes the rounds shorter: what people look at and the rest each take at most a third of the paces.
 * Play money answers from what it hears live, and its reader keeps the allowance: there a fast pace asks the exchange for nothing more.
 * After a restart its reader misses a minute or two of each market until it has read them, and says until when it knows the rest.
 *
 * The same pace reads every market's days: all of them once, in one read of at most about 45 units, and after that only the day that
 * just ended. When a line and the days are both due they take turns, so a pace never costs more than one read.
 */
export class VenueDayLines implements DayLinesReader {
  private venueId: string | null = null;
  private lines = new Map<string, KeptLine>();
  private readonly tried = new Map<string, number>();
  private readonly triedDays = new Map<string, number>();
  private daysLast = false;
  private listed: Listed | null = null;
  private listing: Promise<Listed> | null = null;
  private generation = 0;
  private readonly cachedAnswers = new Map<DayLineStep, CachedAnswer<DayLines>>();
  private cachedCompactHalfHours: CachedAnswer<CompactHalfHoursPayload> | null = null;
  private cachedDays: CachedAnswer<EveryMarketsDays> | null = null;
  private cachedCompactDays: CachedAnswer<EveryMarketsDays> | null = null;
  private cachedHourly: CachedAnswer<EveryHourlyRsi> | null = null;

  private readonly startedMs: number;
  private practice = false;

  constructor(private readonly deps: { door: Door; store: DayLineStore; now: () => Date; paceMs: number }) {
    this.startedMs = deps.now().getTime();
  }

  private invalidate(): void {
    this.generation += 1;
    this.cachedAnswers.clear();
    this.cachedCompactHalfHours = null;
    this.cachedDays = null;
    this.cachedCompactDays = null;
    this.cachedHourly = null;
  }

  async answer(every: DayLineStep = '1h', opts?: { readonly compact?: boolean }): Promise<DayLines> {
    const listed = this.listed ?? (await this.list());
    const now = this.deps.now().getTime();
    if (opts?.compact && every === '30m') {
      const hit = this.cachedCompactHalfHours;
      if (hit && hit.generation === this.generation && now >= hit.builtAtMs && now <= hit.validUntilMs) {
        return Object.freeze({ kept: true, asOf: new Date(now).toISOString(), lines: hit.value.lines, compact: hit.value.compact });
      }
      const oldest = now - HALVES_SHOWN_FOR_MS;
      let validUntilMs = Number.POSITIVE_INFINITY;
      const lines: Record<string, DayLine> = {};
      const compact: Record<string, CompactDayLine> = {};
      for (const [symbol, kept] of this.lines) {
        if (!listed.symbolSet.has(symbol)) continue;
        const readAtMs = readAtMsOf(kept);
        if (readAtMs < oldest) continue;
        const expiresAt = readAtMs + HALVES_SHOWN_FOR_MS;
        if (expiresAt < validUntilMs) validUntilMs = expiresAt;
        const encoded = compactHalfHourOf(kept);
        if (encoded !== null) compact[symbol] = encoded;
        else lines[symbol] = plainLineOf(kept);
      }
      Object.freeze(lines);
      Object.freeze(compact);
      const payload: CompactHalfHoursPayload = Object.freeze({ lines, compact });
      this.cachedCompactHalfHours = { generation: this.generation, builtAtMs: now, validUntilMs, value: payload };
      return Object.freeze({ kept: true, asOf: new Date(now).toISOString(), lines, compact });
    }
    const hit = this.cachedAnswers.get(every);
    if (hit && hit.generation === this.generation && now >= hit.builtAtMs && now <= hit.validUntilMs) {
      return hit.value;
    }
    const ttl = every === '1h' ? SHOWN_FOR_MS : HALVES_SHOWN_FOR_MS;
    const oldest = now - ttl;
    let validUntilMs = Number.POSITIVE_INFINITY;
    const lines: Record<string, DayLine> = {};
    for (const [symbol, kept] of this.lines) {
      if (!listed.symbolSet.has(symbol)) continue;
      const readAtMs = readAtMsOf(kept);
      if (readAtMs < oldest) continue;
      const expiresAt = readAtMs + ttl;
      if (expiresAt < validUntilMs) validUntilMs = expiresAt;
      lines[symbol] = every === '1h' ? hourly(kept) : plainLineOf(kept);
    }
    Object.freeze(lines);
    const value: DayLines = Object.freeze({ kept: true, lines });
    this.cachedAnswers.set(every, { generation: this.generation, builtAtMs: now, validUntilMs, value });
    return value;
  }

  async days(opts?: { readonly compact?: boolean }): Promise<EveryMarketsDays> {
    const listed = this.listed ?? (await this.list());
    const now = this.deps.now().getTime();
    if (opts?.compact) {
      const hit = this.cachedCompactDays;
      if (hit && hit.generation === this.generation && now >= hit.builtAtMs && now <= hit.validUntilMs) {
        return hit.value;
      }
      const oldest = now - SHOWN_FOR_MS;
      let validUntilMs = Number.POSITIVE_INFINITY;
      const markets: Record<string, MarketDays> = {};
      const compact: Record<string, CompactMarketDays> = {};
      for (const [symbol, kept] of this.lines) {
        const past = kept.here;
        if (!listed.symbolSet.has(symbol) || !past) continue;
        const readAtMs = readAtMsOf(kept);
        const freshWeekAgo = readAtMs >= oldest ? (kept.weekAgo ?? null) : null;
        if (freshWeekAgo !== null) {
          const expiresAt = readAtMs + SHOWN_FOR_MS;
          if (expiresAt < validUntilMs) validUntilMs = expiresAt;
        }
        const encoded = compactClosesOf(past);
        if (encoded !== null) {
          const entry: CompactMarketDays = {
            firstDay: past.firstDay,
            scale: encoded.scale,
            close: encoded.close,
            since: past.since,
            top: past.top,
            weekAgo: freshWeekAgo,
          };
          Object.freeze(entry);
          compact[symbol] = entry;
        } else {
          const entry: MarketDays = { ...past, weekAgo: freshWeekAgo };
          Object.freeze(entry);
          markets[symbol] = entry;
        }
      }
      Object.freeze(markets);
      Object.freeze(compact);
      const value: EveryMarketsDays = Object.freeze({ kept: true, markets, compact });
      this.cachedCompactDays = { generation: this.generation, builtAtMs: now, validUntilMs, value };
      return value;
    }
    const hit = this.cachedDays;
    if (hit && hit.generation === this.generation && now >= hit.builtAtMs && now <= hit.validUntilMs) {
      return hit.value;
    }
    const oldest = now - SHOWN_FOR_MS;
    let validUntilMs = Number.POSITIVE_INFINITY;
    const markets: Record<string, MarketDays> = {};
    for (const [symbol, kept] of this.lines) {
      const past = kept.here;
      if (!listed.symbolSet.has(symbol) || !past) continue;
      const readAtMs = readAtMsOf(kept);
      const freshWeekAgo = readAtMs >= oldest ? (kept.weekAgo ?? null) : null;
      if (freshWeekAgo !== null) {
        const expiresAt = readAtMs + SHOWN_FOR_MS;
        if (expiresAt < validUntilMs) validUntilMs = expiresAt;
      }
      const entry: MarketDays = { ...past, weekAgo: freshWeekAgo };
      Object.freeze(entry);
      markets[symbol] = entry;
    }
    Object.freeze(markets);
    const value: EveryMarketsDays = Object.freeze({ kept: true, markets });
    this.cachedDays = { generation: this.generation, builtAtMs: now, validUntilMs, value };
    return value;
  }

  async hourlyRsi(): Promise<EveryHourlyRsi> {
    const listed = this.listed ?? (await this.list());
    const now = this.deps.now().getTime();
    const hit = this.cachedHourly;
    if (hit && hit.generation === this.generation && now >= hit.builtAtMs && now <= hit.validUntilMs) return hit.value;
    // Only the hour that closed last: one from before it is no number of now.
    const end = Math.floor(now / HOUR_MS) * HOUR_MS;
    const markets: Record<string, HourlyRsi> = {};
    for (const [symbol, { hourly: one }] of this.lines)
      if (one && listed.symbolSet.has(symbol) && Date.parse(one.closedAt) === end) markets[symbol] = one;
    Object.freeze(markets);
    const value: EveryHourlyRsi = Object.freeze({ kept: true, markets });
    this.cachedHourly = { generation: this.generation, builtAtMs: now, validUntilMs: end + HOUR_MS - 1, value };
    return value;
  }

  sinceClose(venueId: string, symbol: string, closedAt: Date): SinceClose {
    const kept = venueId === this.venueId ? this.lines.get(symbol)?.atClose : undefined;
    const at = closedAt.toISOString();
    const standsYet = this.deps.now().getTime() - closedAt.getTime() < CLOSE_BEFORE_STANDS_MS;
    return kept && (kept.at === at || (kept.price !== null && standsYet)) ? kept : { at, price: null };
  }

  async tick(): Promise<void> {
    const { symbols, closedAt } = await this.list();
    const at = this.deps.now().getTime();
    const line = this.nextOf(symbols, closedAt, at);
    const days = this.nextDaysOf(symbols, at);
    this.daysLast = days !== null && (line === null || !this.daysLast);
    if (this.daysLast && days !== null) await this.readDays(days, at);
    else if (line !== null) await this.readLine(line, closedAt.get(line), at);
  }

  private endOfDays(symbol: string): number {
    const past = this.lines.get(symbol)?.here;
    return past ? Date.parse(past.firstDay) + past.close.length * DAY_MS : 0;
  }

  /**
   * Those never read come first, the most traded of them before the others. A market whose line hasn't come past midnight yet has no answer for the day
   * that ended either: after a start at night asking for it held up the lines of all the others.
   */
  private nextDaysOf(symbols: readonly string[], now: number): string | null {
    const today = Math.floor(now / DAY_MS) * DAY_MS;
    const due = symbols.filter((symbol) => {
      const line = this.lines.get(symbol);
      // Even a line from today can predate a restart. Both slots can otherwise be waiting for history the reader is still repairing.
      if (!line || readAtMsOf(line) < (this.practice ? Math.max(today, this.startedMs) : today)) return false;
      return this.endOfDays(symbol) < today && now - (this.triedDays.get(symbol) ?? 0) >= RETRY_DAYS_MS;
    });
    return due.find((symbol) => this.endOfDays(symbol) === 0) ?? due[0] ?? null;
  }

  private async readDays(symbol: string, at: number): Promise<void> {
    const today = Math.floor(at / DAY_MS) * DAY_MS;
    this.triedDays.set(symbol, at);
    const known = this.lines.get(symbol)?.here;
    // and today, which isn't over yet and is left out
    const limit = (today - (known ? this.endOfDays(symbol) : FIRST_DAY_MS)) / DAY_MS + 1;
    const days = await this.deps.door.marketCandles({ symbol, interval: '1d', limit });
    const past = pastOf(known, days.value, at);
    const line = this.lines.get(symbol);
    if (!past || !line || this.venueId === null) return;
    const kept = { ...line, here: past };
    this.lines.set(symbol, kept);
    this.invalidate();
    await this.deps.store.save(this.venueId, symbol, kept);
  }

  private async readLine(next: string, closed: Date | undefined, at: number): Promise<void> {
    if (this.venueId === null) return;
    this.tried.set(next, at);
    const known = this.lines.get(next)?.atClose;
    const toRead = closed && (known?.at !== closed.toISOString() || known.price === null) ? closed : null;
    const back = toRead ? Math.ceil((at - toRead.getTime()) / HOUR_MS) + QUIET_BEFORE_CLOSE_HOURS : 0;
    const read = await this.deps.door.marketCandles({
      symbol: next,
      interval: '30m',
      limit: (Math.max(WEEK_HOURS, back) * HOUR_MS) / SLICE_MS,
      soFar: true,
    });
    const before = this.lines.get(next);
    // a line says when it was read, and after that nothing is known: an answer from before is a line read then
    const knownTo = Math.min(at, read.reportedAt?.getTime() ?? at);
    if (read.value.length === 0 || (before && knownTo <= Date.parse(before.readAt))) return;
    const reached = toRead && toRead.getTime() <= knownTo ? toRead : null;
    const last = reached && read.value.findLast((c) => c.openAt.getTime() + SLICE_MS <= reached.getTime());
    const atClose = reached ? { at: reached.toISOString(), price: last ? formatAmount(last.closePrice) : null } : closed && known;
    const value = read.value
      .map((c) => ({ ...c, openAt: c.openAt.getTime() }))
      .filter((c) => c.openAt > knownTo - HOURS * HOUR_MS && c.openAt <= knownTo);
    if (!value.length) return;
    const here = before?.here;
    const lastHour = hourlyRsiOf(read.value, knownTo);
    const line: KeptLine = {
      ...lineOf(new Date(knownTo).toISOString(), value),
      ...(atClose ? { atClose } : {}),
      weekAgo: weekAgoOf(read.value, knownTo),
      ...(lastHour ? { hourly: lastHour } : {}),
      ...(here ? { here } : {}),
    };
    this.lines.set(next, line);
    this.invalidate();
    await this.deps.store.save(this.venueId, next, line);
  }

  /** The one that waits longest for its turn, measured by its round, and what people look at counts twice. */
  private nextOf(symbols: readonly string[], closedAt: ReadonlyMap<string, Date>, now: number): string | null {
    const { door, paceMs } = this.deps;
    // Every comparison uses Bitcoin. A read at the boundary may still lack the first trade of the new hour.
    const hour = Math.floor(now / HOUR_MS) * HOUR_MS;
    const benchmark = 'BTC-PERP';
    if (this.practice && symbols.includes(benchmark)) {
      const tried = this.tried.get(benchmark) ?? 0;
      const line = this.lines.get(benchmark);
      const open = line?.openAt.at(-1);
      if (now - tried >= RETRY_MS && (!open || Date.parse(open) < hour || (tried === 0 && line && readAtMsOf(line) < this.startedMs)))
        return benchmark;
    }
    const near = new Set(
      symbols.filter((symbol, place) => place < MOST_TRADED || now - (door.lookedAt.get(symbol) ?? 0) < LOOKED_AT_FOR_MS),
    );
    const roundOf = (many: number) => (ROUNDS.find((minutes) => minutes * 60_000 >= 3 * many * paceMs) ?? 30) * 60_000;
    const soon = roundOf(near.size);
    const later = Math.max(soon, roundOf(symbols.length - near.size));
    let best: { symbol: string; waits: number } | null = null;
    for (const symbol of symbols) {
      const line = this.lines.get(symbol);
      const tried = this.tried.get(symbol) ?? 0;
      const closed = closedAt.get(symbol);
      const first = line === undefined || (closed !== undefined && line.atClose?.at !== closed.toISOString());
      const readAt = first ? 0 : readAtMsOf(line);
      // A read after the hour can still predate its first trade. Look again on the short
      // round until there is a real opening bar, then return to the market's usual pace.
      const open = line?.openAt.at(-1);
      const missingOpen = this.practice && readAt >= hour && (!open || Date.parse(open) < hour);
      const round = near.has(symbol) || missingOpen ? soon : later;
      // The practice reader needs a turn to queue each repair. Waiting until the next round before asking for the first
      // time can waste nearly half an hour. A later visit still respects both the retry delay and the normal rounds.
      const queueRepair = this.practice && tried === 0 && readAt < this.startedMs;
      const last = missingOpen ? Math.max(tried, readAt) : readAt;
      if (now - tried < RETRY_MS || (!queueRepair && Math.floor(now / round) === Math.floor(last / round))) continue;
      // Give the first pass after restart and the missing closes the same round. Otherwise
      // refreshing busy markets that already have a close can precede hundreds still waiting for it.
      const age = now - Math.max(tried, readAt);
      const waits = queueRepair || (this.practice && readAt < hour) ? age / soon : (age / round) * (near.has(symbol) ? 2 : 1);
      if (best === null || waits > best.waits) best = { symbol, waits };
    }
    return best?.symbol ?? null;
  }

  private async list(): Promise<Listed> {
    if (this.listed && this.deps.now().getTime() - this.listed.at < LISTED_TTL_MS) return this.listed;
    // several reads may be on their way at once, and what is kept is taken in only once
    this.listing ??= this.readList().finally(() => {
      this.listing = null;
    });
    return this.listing;
  }

  private async readList(): Promise<Listed> {
    const now = this.deps.now().getTime();
    const [markets, tickers] = await Promise.all([this.deps.door.markets(), this.deps.door.publicTickers()]);
    const venueChanged = this.venueId !== markets.venueId;
    if (venueChanged) {
      this.practice = (await this.deps.door.venue()).venue.practice === true;
      this.lines = new Map(await this.deps.store.all(markets.venueId));
      // Older entries can contain candles beyond the known end. Neither the compact nor the hourly reply may use one to prove a close.
      for (const [symbol, line] of this.lines) {
        const end = readAtMsOf(line);
        if (Date.parse(line.openAt.at(-1) ?? '') > end) {
          this.lines.set(symbol, {
            ...line,
            ...lineOf(
              line.readAt,
              slicesOf(line).filter((c) => c.openAt <= end),
            ),
          });
        }
      }
      this.venueId = markets.venueId;
    }
    const symbols = markets.value
      .filter((m) => m.listing.open && !m.listing.delisted)
      .map(({ symbol }) => ({ symbol, volume: parseAmount(tickers.value[symbol]?.quoteVolume ?? '0') }))
      .sort((a, b) => (a.volume === b.volume ? 0 : a.volume > b.volume ? -1 : 1))
      .map(({ symbol }) => symbol);
    const closedAt = new Map(
      markets.value.flatMap((m): [string, Date][] => {
        const closed = m.session.known ? m.session.value.schedule?.lastCloseAt : undefined;
        return closed ? [[m.symbol, closed]] : [];
      }),
    );
    const prev = this.listed;
    const symbolSet = new Set(symbols);
    const symbolsChanged = prev === null || prev.symbolSet.size !== symbolSet.size || symbols.some((symbol) => !prev.symbolSet.has(symbol));
    this.listed = { at: now, symbols, symbolSet, closedAt };
    if (venueChanged || symbolsChanged) this.invalidate();
    return this.listed;
  }
}
