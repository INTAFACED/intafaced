import type { Sql } from 'postgres';
import { z } from 'zod';
import { dayLineSchema, type DayLine, type DayLines } from '@intafaced/contracts/trade-day-lines-procedures';
import { marketDaysSchema, type EveryMarketsDays, type MarketDays } from '@intafaced/contracts/trade-market-days-procedures';
import type { VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueDoor } from './user-venue-door.js';

const HOURS = 25;
const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** The hour a week ago is in the same read, and a hole of two hours there still leaves a price. */
const WEEK_HOURS = 7 * 24 + 3;
/** Ninety days ago, and the day before it, in which that moment may lie. */
const KEPT_DAYS = 92;
/** The practice exchange holds a little more than this of every market already, so the first page costs it no read. */
const FIRST_PAGE_DAYS = 400;
const PAGE_DAYS = 720;
/** A market that began today has no day yet, and one the exchange didn't answer for waits its turn. */
const RETRY_DAYS_MS = 5 * 60_000;
/** A page whose first month holds nothing reaches back to before the market began. */
const BEFORE_IT_BEGAN_MS = 30 * DAY_MS;
const LISTED_TTL_MS = 60_000;
const RETRY_MS = 30_000;
/** The candles are hourly, so a line is read again only after this. */
const FRESH_FOR_MS = 30 * 60_000;
/** A line older than this is no longer the last day, so nothing is shown until it is read again. */
const SHOWN_FOR_MS = 2 * HOUR_MS;
/** A market that didn't trade in the last hour before a close is worth what it last traded at, at most this many hours earlier. */
const QUIET_BEFORE_CLOSE_HOURS = 24;
/** After a close every stock is read again within minutes. Until its turn, its change still counts from the close before, and says so. */
const CLOSE_BEFORE_STANDS_MS = HOUR_MS;

type SinceClose = NonNullable<VenueTickerRow['sinceClose']>;
const pastSchema = marketDaysSchema.omit({ weekAgo: true });
type Past = z.infer<typeof pastSchema>;
/** A market's line, its price at the last close of its home exchange where its change counts from that, its price a week ago and its days here. */
type KeptLine = DayLine & { readonly atClose?: SinceClose; readonly weekAgo?: MarketDays['weekAgo']; readonly here?: Past };
const keptLineSchema = dayLineSchema.extend({
  atClose: z.object({ at: z.string(), price: z.string().nullable() }).optional(),
  weekAgo: marketDaysSchema.shape.weekAgo.optional(),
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
  answer(): Promise<DayLines>;
  /** The last three months of every market. */
  days(): Promise<EveryMarketsDays>;
  /** What a market's change since its home exchange's last close counts from. Null where no prices are kept, so it stays a day's change. */
  sinceClose(venueId: string, symbol: string, closedAt: Date): SinceClose | null;
}

export const NO_DAY_LINES: DayLinesReader = {
  answer: async () => ({ kept: false, lines: {} }),
  days: async () => ({ kept: false, markets: {} }),
  sinceClose: () => null,
};

type Door = Pick<UserVenueDoor, 'markets' | 'publicTickers' | 'marketCandles'>;
type Candle = Awaited<ReturnType<Door['marketCandles']>>['value'][number];

/** What it cost a week before `now`: the close of the hour that ended then, or of the one or two before when nobody traded in it. */
export function weekAgoOf(hours: readonly Candle[], now: number): MarketDays['weekAgo'] {
  const then = now - 7 * DAY_MS;
  const last = hours.findLast((c) => c.openAt.getTime() + HOUR_MS <= then);
  if (!last || then - last.openAt.getTime() >= 4 * HOUR_MS) return null;
  return { at: new Date(last.openAt.getTime() + HOUR_MS).toISOString(), price: formatAmount(last.closePrice) };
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
 * Keeps every listed market's last day of hourly candles, so one read draws every small chart.
 *
 * External: The first candle read of a coin costs about 21 of the 1,200 units a minute Hyperliquid's test network allows
 * the whole box, and the watches that guard a person's position draw on the same background share. So this reads one market
 * a pace: those never read first, the most traded of them first, then those whose home exchange has closed since, then the
 * oldest, and nothing while every line is fresh. The price at that close comes from the same read, which reaches back to it.
 *
 * The same pace reads every market's days: all of them once, a page at a time, and after that only the day that just ended. When a
 * line and a page of days are both due they take turns, so a pace never costs more than one read.
 */
export class VenueDayLines implements DayLinesReader {
  private venueId: string | null = null;
  private lines = new Map<string, KeptLine>();
  private readonly tried = new Map<string, number>();
  private readonly triedDays = new Map<string, number>();
  /** The pages of a market's days read so far. What is known of it is kept only once they reach its first day. */
  private readonly pages = new Map<string, { today: number; days: readonly Candle[] }>();
  private daysLast = false;
  private listed: { at: number; symbols: readonly string[]; closedAt: ReadonlyMap<string, Date> } | null = null;

  constructor(private readonly deps: { door: Door; store: DayLineStore; now: () => Date }) {}

  async answer(): Promise<DayLines> {
    const listed = new Set((this.listed ?? (await this.list())).symbols);
    const oldest = this.deps.now().getTime() - SHOWN_FOR_MS;
    const lines: Record<string, DayLine> = {};
    for (const [symbol, { atClose: _, weekAgo: _week, here: _here, ...line }] of this.lines)
      if (listed.has(symbol) && Date.parse(line.readAt) >= oldest) lines[symbol] = line;
    return { kept: true, lines };
  }

  async days(): Promise<EveryMarketsDays> {
    const listed = new Set((this.listed ?? (await this.list())).symbols);
    const oldest = this.deps.now().getTime() - SHOWN_FOR_MS;
    const markets: Record<string, MarketDays> = {};
    for (const [symbol, { readAt, weekAgo, here: past }] of this.lines)
      if (listed.has(symbol) && past) markets[symbol] = { ...past, weekAgo: Date.parse(readAt) >= oldest ? (weekAgo ?? null) : null };
    return { kept: true, markets };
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

  /** Those never read come first, the most traded of them before the others. */
  private nextDaysOf(symbols: readonly string[], now: number): string | null {
    const today = Math.floor(now / DAY_MS) * DAY_MS;
    const due = symbols.filter(
      (symbol) => this.lines.has(symbol) && this.endOfDays(symbol) < today && now - (this.triedDays.get(symbol) ?? 0) >= RETRY_DAYS_MS,
    );
    return due.find((symbol) => this.endOfDays(symbol) === 0) ?? due[0] ?? null;
  }

  private async readDays(symbol: string, at: number): Promise<void> {
    const today = Math.floor(at / DAY_MS) * DAY_MS;
    this.triedDays.set(symbol, at);
    const known = this.lines.get(symbol)?.here;
    const days = known ? await this.lastDays(symbol, (today - this.endOfDays(symbol)) / DAY_MS + 1) : await this.nextPage(symbol, today);
    if (days === null) return void this.triedDays.delete(symbol);
    const past = pastOf(known, days, at);
    const line = this.lines.get(symbol);
    if (!past || !line || this.venueId === null) return;
    const kept = { ...line, here: past };
    this.lines.set(symbol, kept);
    await this.deps.store.save(this.venueId, symbol, kept);
  }

  private async lastDays(symbol: string, limit: number): Promise<readonly Candle[]> {
    return (await this.deps.door.marketCandles({ symbol, interval: '1d', limit })).value;
  }

  /** Reads one page further back, and gives every day of the market once a page reaches the first. */
  private async nextPage(symbol: string, today: number): Promise<readonly Candle[] | null> {
    // A page read before midnight holds a day that wasn't over yet, so the next day begins again.
    const read = this.pages.get(symbol);
    const have = read?.today === today ? read.days : [];
    const openBefore = have[0]?.openAt;
    const page = openBefore
      ? (await this.deps.door.marketCandles({ symbol, interval: '1d', limit: PAGE_DAYS, openBefore })).value.filter(
          (c) => c.openAt < openBefore,
        )
      : await this.lastDays(symbol, FIRST_PAGE_DAYS);
    const days = [...page, ...have];
    const from = openBefore ? openBefore.getTime() - PAGE_DAYS * DAY_MS : today + DAY_MS - FIRST_PAGE_DAYS * DAY_MS;
    const first = page[0];
    if (first && first.baseVolume > 0n && first.openAt.getTime() - from < BEFORE_IT_BEGAN_MS) {
      this.pages.set(symbol, { today, days });
      return null;
    }
    this.pages.delete(symbol);
    return days;
  }

  private async readLine(next: string, closed: Date | undefined, at: number): Promise<void> {
    if (this.venueId === null) return;
    this.tried.set(next, at);
    const known = this.lines.get(next)?.atClose;
    const toRead = closed && (known?.at !== closed.toISOString() || known.price === null) ? closed : null;
    const back = toRead ? Math.ceil((at - toRead.getTime()) / HOUR_MS) + QUIET_BEFORE_CLOSE_HOURS : 0;
    const read = await this.deps.door.marketCandles({ symbol: next, interval: '1h', limit: Math.max(WEEK_HOURS, back) });
    if (read.value.length === 0) return;
    const last = toRead && read.value.findLast((c) => c.openAt.getTime() + HOUR_MS <= toRead.getTime());
    const atClose = toRead ? { at: toRead.toISOString(), price: last ? formatAmount(last.closePrice) : null } : closed && known;
    const value = read.value.filter((c) => c.openAt.getTime() > at - HOURS * HOUR_MS);
    const here = this.lines.get(next)?.here;
    const line: KeptLine = {
      readAt: new Date(at).toISOString(),
      openAt: value.map((c) => c.openAt.toISOString()),
      open: value.map((c) => formatAmount(c.openPrice)),
      high: value.map((c) => formatAmount(c.highPrice)),
      low: value.map((c) => formatAmount(c.lowPrice)),
      close: value.map((c) => formatAmount(c.closePrice)),
      volume: value.map((c) => formatAmount(c.baseVolume)),
      ...(atClose ? { atClose } : {}),
      weekAgo: weekAgoOf(read.value, at),
      ...(here ? { here } : {}),
    };
    this.lines.set(next, line);
    await this.deps.store.save(this.venueId, next, line);
  }

  private nextOf(symbols: readonly string[], closedAt: ReadonlyMap<string, Date>, now: number): string | null {
    const closedSince = (symbol: string) => {
      const closed = closedAt.get(symbol);
      return closed !== undefined && this.lines.get(symbol)?.atClose?.at !== closed.toISOString();
    };
    const turn = (symbol: string) => {
      const line = this.lines.get(symbol);
      const tried = this.tried.get(symbol) ?? 0;
      const first = line === undefined ? 0 : closedSince(symbol) ? 1 : null;
      return first !== null && now - tried >= RETRY_MS ? first : Math.max(tried, line ? Date.parse(line.readAt) : 0);
    };
    const due = (symbol: string) => {
      const line = this.lines.get(symbol);
      return line === undefined || closedSince(symbol) || now - Date.parse(line.readAt) >= FRESH_FOR_MS;
    };
    let best: { symbol: string; turn: number } | null = null;
    for (const symbol of symbols) if (due(symbol) && (best === null || turn(symbol) < best.turn)) best = { symbol, turn: turn(symbol) };
    return best?.symbol ?? null;
  }

  private async list(): Promise<{ symbols: readonly string[]; closedAt: ReadonlyMap<string, Date> }> {
    const now = this.deps.now().getTime();
    if (this.listed && now - this.listed.at < LISTED_TTL_MS) return this.listed;
    const [markets, tickers] = await Promise.all([this.deps.door.markets(), this.deps.door.publicTickers()]);
    if (this.venueId !== markets.venueId) {
      this.lines = new Map(await this.deps.store.all(markets.venueId));
      this.pages.clear();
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
    this.listed = { at: now, symbols, closedAt };
    return this.listed;
  }
}
