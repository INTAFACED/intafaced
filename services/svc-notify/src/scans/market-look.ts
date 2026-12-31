import { rowsOf, type Row, type Rsis, type ScanMarket, type ScanQuote, type Since } from '@intafaced/conditions/scan';
import { scanMarketOf } from '@intafaced/conditions/scan-market';
import type { ScanAsk, ScanMetric, ScanSpan } from '@intafaced/contracts/scan-rules';
import { TRADE_DAY_LINES, type DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import { TRADE_HOURLY_RSI } from '@intafaced/contracts/trade-hourly-rsi-procedures';
import { TRADE_OPEN_INTEREST } from '@intafaced/contracts/trade-open-interest-procedures';
import { venueMarketStatesSchema, venueTickersReadSchema } from '@intafaced/contracts/trade-venue-door';
import { isRecord } from '@intafaced/contracts/guards';
import type { z } from 'zod';

/** One look at every market, for all scans that are watched. */
export interface MarketLook {
  readonly at: number;
  /** `own`: their own listings stand there by themselves, also where another one of the same coin trades more. */
  rows(span: ScanSpan, own: boolean): readonly Row[];
}
export type LookReader = (asks: readonly ScanAsk[]) => Promise<MarketLook | null>;

/** Prices older than this are no prices of now. */
const STALE_MS = 60_000;
const TIMEOUT_MS = 8_000;
const BY_THE_HOUR: readonly ScanMetric[] = ['strength', 'turnover', 'range', 'btc4h', 'volumeChange', 'rsi'];

const barsOf = (line: DayLine) =>
  line.openAt.flatMap((openAt, i) => {
    const [o, h, l, c, v] = [line.open[i], line.high[i], line.low[i], line.close[i], line.volume[i]].map(Number);
    return o === undefined || h === undefined || l === undefined || c === undefined || v === undefined
      ? []
      : [{ t: Date.parse(openAt), o, h, l, c, v }];
  });

/**
 * Reads what the desk's scanner reads, from the same public answers, and works it out with the same code. Without prices of now there is no look at all. A
 * part that didn't come leaves its figures unknown, and what is unknown neither matches nor counts as a miss.
 */
export function createMarketLook(options: {
  readonly baseUrl: string;
  readonly fetchImpl?: typeof fetch;
  readonly clock?: () => number;
}): LookReader {
  const doFetch = options.fetchImpl ?? fetch,
    clock = options.clock ?? Date.now,
    base = options.baseUrl.replace(/\/+$/, '');
  async function get<T extends z.ZodType>(path: string, schema: T): Promise<z.output<T> | null> {
    try {
      const res = await doFetch(`${base}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) return null;
      const read = schema.safeParse(await res.json());
      return read.success ? read.data : null;
    } catch {
      return null;
    }
  }
  /** A procedure as anybody may ask it. */
  async function ask<T extends z.ZodType>(path: string, input: unknown, schema: T): Promise<z.output<T> | null> {
    try {
      const res = await doFetch(`${base}/trpc/${path}?input=${encodeURIComponent(JSON.stringify(input))}`, {
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!res.ok) return null;
      const body: unknown = await res.json();
      const read = schema.safeParse(isRecord(body) && isRecord(body.result) ? body.result.data : null);
      return read.success ? read.data : null;
    } catch {
      return null;
    }
  }

  return async (asks) => {
    const asked = new Set(asks.flatMap((one) => one.when.map((x) => x.of))),
      hourly = BY_THE_HOUR.some((of) => asked.has(of)),
      spans = asked.has('interest') ? [...new Set(asks.map((one) => one.span))] : [];
    const [states, tickers, lines, rsis, interest] = await Promise.all([
      get('/api/v1/venue/market-states', venueMarketStatesSchema),
      get('/api/v1/venue/tickers', venueTickersReadSchema),
      hourly ? ask(TRADE_DAY_LINES.path, { every: '1h' }, TRADE_DAY_LINES.output) : null,
      asked.has('rsi') ? ask(TRADE_HOURLY_RSI.path, {}, TRADE_HOURLY_RSI.output) : null,
      spans.length ? ask(TRADE_OPEN_INTEREST.path, { hours: spans }, TRADE_OPEN_INTEREST.output) : null,
    ]);
    const now = clock();
    if (!states || !tickers || now - Math.min(Date.parse(states.asOf), Date.parse(tickers.asOf)) > STALE_MS) return null;
    const markets: ScanMarket[] = [],
      quotes: Record<string, ScanQuote> = {};
    for (const state of states.value.markets) {
      const one = scanMarketOf(state, tickers.value[state.symbol], now);
      if (!one) continue;
      markets.push(one.m);
      quotes[one.m.id] = one.q;
    }
    const days = Object.fromEntries(Object.entries(lines?.lines ?? {}).map(([symbol, line]) => [symbol, barsOf(line)])),
      told: Rsis = rsis?.markets ?? {};
    const sinceOf = (span: ScanSpan): ((id: string) => Since | null) => {
      const all = interest?.spans.find((one) => one.hours === span)?.markets;
      return (id) => {
        const one = all?.[id],
          mark = Number(quotes[id]?.mark);
        return one ? { at: Date.parse(one.from), held: Number(one.change), price: mark / Number(one.mark) - 1 } : null;
      };
    };
    const made = new Map<string, readonly Row[]>();
    return {
      at: now,
      rows(span, own) {
        const key = `${span} ${own}`,
          known = made.get(key);
        if (known) return known;
        const rows = rowsOf({ markets, quotes, days, rsis: told, now, span, since: sinceOf(span), exactListings: own });
        made.set(key, rows);
        return rows;
      },
    };
  };
}
