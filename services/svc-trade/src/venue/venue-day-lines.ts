import type { Sql } from 'postgres';
import { z } from 'zod';
import { dayLineSchema, type DayLine, type DayLines } from '@intafaced/contracts/trade-day-lines-procedures';
import type { VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueDoor } from './user-venue-door.js';

const HOURS = 25;
const HOUR_MS = 60 * 60_000;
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
/** A market's line, and its price at the last close of its home exchange where its change counts from that. */
type KeptLine = DayLine & { readonly atClose?: SinceClose };
const keptLineSchema = dayLineSchema.extend({
  atClose: z.object({ at: z.string(), price: z.string().nullable() }).optional(),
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
  /** What a market's change since its home exchange's last close counts from. Null where no prices are kept, so it stays a day's change. */
  sinceClose(venueId: string, symbol: string, closedAt: Date): SinceClose | null;
}

export const NO_DAY_LINES: DayLinesReader = { answer: async () => ({ kept: false, lines: {} }), sinceClose: () => null };

type Door = Pick<UserVenueDoor, 'markets' | 'publicTickers' | 'marketCandles'>;

/**
 * Keeps every listed market's last day of hourly candles, so one read draws every small chart.
 *
 * External: The first candle read of a coin costs about 21 of the 1,200 units a minute Hyperliquid's test network allows
 * the whole box, and the watches that guard a person's position draw on the same background share. So this reads one market
 * a pace: those never read first, the most traded of them first, then those whose home exchange has closed since, then the
 * oldest, and nothing while every line is fresh. The price at that close comes from the same read, which reaches back to it.
 */
export class VenueDayLines implements DayLinesReader {
  private venueId: string | null = null;
  private lines = new Map<string, KeptLine>();
  private readonly tried = new Map<string, number>();
  private listed: { at: number; symbols: readonly string[]; closedAt: ReadonlyMap<string, Date> } | null = null;

  constructor(private readonly deps: { door: Door; store: DayLineStore; now: () => Date }) {}

  async answer(): Promise<DayLines> {
    const listed = new Set((this.listed ?? (await this.list())).symbols);
    const oldest = this.deps.now().getTime() - SHOWN_FOR_MS;
    const lines: Record<string, DayLine> = {};
    for (const [symbol, { atClose: _, ...line }] of this.lines)
      if (listed.has(symbol) && Date.parse(line.readAt) >= oldest) lines[symbol] = line;
    return { kept: true, lines };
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
    const next = this.nextOf(symbols, closedAt, at);
    if (next === null || this.venueId === null) return;
    this.tried.set(next, at);
    const closed = closedAt.get(next);
    const known = this.lines.get(next)?.atClose;
    const toRead = closed && (known?.at !== closed.toISOString() || known.price === null) ? closed : null;
    const back = toRead ? Math.ceil((at - toRead.getTime()) / HOUR_MS) + QUIET_BEFORE_CLOSE_HOURS : 0;
    const read = await this.deps.door.marketCandles({ symbol: next, interval: '1h', limit: Math.max(HOURS, back) });
    if (read.value.length === 0) return;
    const last = toRead && read.value.findLast((c) => c.openAt.getTime() + HOUR_MS <= toRead.getTime());
    const atClose = toRead ? { at: toRead.toISOString(), price: last ? formatAmount(last.closePrice) : null } : closed && known;
    const value = read.value.filter((c) => c.openAt.getTime() > at - HOURS * HOUR_MS);
    const line: KeptLine = {
      readAt: new Date(at).toISOString(),
      openAt: value.map((c) => c.openAt.toISOString()),
      open: value.map((c) => formatAmount(c.openPrice)),
      high: value.map((c) => formatAmount(c.highPrice)),
      low: value.map((c) => formatAmount(c.lowPrice)),
      close: value.map((c) => formatAmount(c.closePrice)),
      volume: value.map((c) => formatAmount(c.baseVolume)),
      ...(atClose ? { atClose } : {}),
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
