import type { Sql } from 'postgres';
import { z } from 'zod';
import { dayLineSchema, type DayLine, type DayLines } from '@intafaced/contracts/trade-day-lines-procedures';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenueDoor } from './user-venue-door.js';

const HOURS = 25;
const LISTED_TTL_MS = 60_000;
const RETRY_MS = 30_000;
/** The candles are hourly, so a line is read again only after this. */
const FRESH_FOR_MS = 30 * 60_000;
/** A line older than this is no longer the last day, so nothing is shown until it is read again. */
const SHOWN_FOR_MS = 2 * 60 * 60_000;

export interface DayLineStore {
  all(venueId: string): Promise<ReadonlyMap<string, DayLine>>;
  save(venueId: string, symbol: string, line: DayLine): Promise<void>;
}

const Row = z.object({ symbol: z.string(), line: z.unknown() });

export class SqlDayLineStore implements DayLineStore {
  constructor(private readonly sql: Sql) {}

  async all(venueId: string) {
    const rows = Row.array().parse(await this.sql`SELECT symbol, line FROM trade.venue_day_lines WHERE venue_id = ${venueId}`);
    const kept = new Map<string, DayLine>();
    for (const row of rows) {
      const line = dayLineSchema.safeParse(row.line);
      if (line.success) kept.set(row.symbol, line.data);
    }
    return kept;
  }

  async save(venueId: string, symbol: string, line: DayLine) {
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
}

export const NO_DAY_LINES: DayLinesReader = { answer: async () => ({ kept: false, lines: {} }) };

type Door = Pick<UserVenueDoor, 'markets' | 'publicTickers' | 'marketCandles'>;

/**
 * Keeps every listed market's last day of hourly candles, so one read draws every small chart.
 *
 * External: The first candle read of a coin costs about 21 of the 1,200 units a minute Hyperliquid's test network allows
 * the whole box, and the watches that guard a person's position draw on the same background share. So this reads one market
 * a pace: those never read first, the most traded of them first, then the oldest, and nothing while every line is fresh.
 */
export class VenueDayLines implements DayLinesReader {
  private venueId: string | null = null;
  private lines = new Map<string, DayLine>();
  private readonly tried = new Map<string, number>();
  private listed: { at: number; symbols: readonly string[] } | null = null;

  constructor(private readonly deps: { door: Door; store: DayLineStore; now: () => Date }) {}

  async answer(): Promise<DayLines> {
    const listed = new Set(this.listed?.symbols ?? (await this.symbols()));
    const oldest = this.deps.now().getTime() - SHOWN_FOR_MS;
    const lines: Record<string, DayLine> = {};
    for (const [symbol, line] of this.lines) if (listed.has(symbol) && Date.parse(line.readAt) >= oldest) lines[symbol] = line;
    return { kept: true, lines };
  }

  async tick(): Promise<void> {
    const symbols = await this.symbols();
    const at = this.deps.now().getTime();
    const next = this.nextOf(symbols, at);
    if (next === null || this.venueId === null) return;
    this.tried.set(next, at);
    const { value } = await this.deps.door.marketCandles({ symbol: next, interval: '1h', limit: HOURS });
    if (value.length === 0) return;
    const line: DayLine = {
      readAt: new Date(at).toISOString(),
      openAt: value.map((c) => c.openAt.toISOString()),
      open: value.map((c) => formatAmount(c.openPrice)),
      high: value.map((c) => formatAmount(c.highPrice)),
      low: value.map((c) => formatAmount(c.lowPrice)),
      close: value.map((c) => formatAmount(c.closePrice)),
      volume: value.map((c) => formatAmount(c.baseVolume)),
    };
    this.lines.set(next, line);
    await this.deps.store.save(this.venueId, next, line);
  }

  private nextOf(symbols: readonly string[], now: number): string | null {
    const turn = (symbol: string) => {
      const line = this.lines.get(symbol);
      const tried = this.tried.get(symbol) ?? 0;
      return line === undefined && now - tried >= RETRY_MS ? 0 : Math.max(tried, line ? Date.parse(line.readAt) : 0);
    };
    const due = (symbol: string) => {
      const line = this.lines.get(symbol);
      return line === undefined || now - Date.parse(line.readAt) >= FRESH_FOR_MS;
    };
    let best: { symbol: string; turn: number } | null = null;
    for (const symbol of symbols) if (due(symbol) && (best === null || turn(symbol) < best.turn)) best = { symbol, turn: turn(symbol) };
    return best?.symbol ?? null;
  }

  private async symbols(): Promise<readonly string[]> {
    const now = this.deps.now().getTime();
    if (this.listed && now - this.listed.at < LISTED_TTL_MS) return this.listed.symbols;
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
    this.listed = { at: now, symbols };
    return symbols;
  }
}
