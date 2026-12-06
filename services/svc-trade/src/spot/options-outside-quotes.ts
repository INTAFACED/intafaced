import { z } from 'zod';
import { formatAmount, mul, parseAmount, SCALE } from '@intafaced/ledger-client';
import {
  OPTIONS_VOLUME_SOURCE_UNSET,
  OPTIONS_VOLUME_UNAVAILABLE,
  type optionsVolumeAnswer,
} from '@intafaced/contracts/trade-options-volume-procedures';
import { FactsError, OUTSIDE_FETCH_MS, outsideFetch, parseJsonKeepingNumbers, type OutsideFetch } from '../market-facts/outside-json.js';

/**
 * An outside options market's own quotes for the contracts we list, read through this adapter and never kept as a book
 * of ours: the chain shows what that market quotes, named and dated, and our option orders stay paper.
 *
 * `TRADE_OPTIONS_QUOTE_SOURCE`: blank shows no outside quote; `deribit` reads Deribit's public market data, which takes
 * no key and no sign-up.
 */
export const OPTION_QUOTE_SOURCES = ['', 'deribit'] as const;
export type OptionQuoteSourceName = (typeof OPTION_QUOTE_SOURCES)[number];

export interface OptionContractTerms {
  readonly underlying: string;
  readonly expiry: Date;
  readonly strike: string;
  readonly type: 'call' | 'put';
}

/** One contract's quote as the outside market publishes it, in our quote asset (USD-pegged), decimal strings. */
export interface OutsideOptionQuote {
  readonly bid: string | null;
  readonly ask: string | null;
  /** A year, as a ratio: "0.7573" is 75.73%. */
  readonly iv: string | null;
  /** In contracts of one underlying coin. */
  readonly openInterest: string | null;
  /** The last 24 hours, in contracts. */
  readonly volume: string | null;
  /** The market's own delta, signed. */
  readonly delta: string | null;
  /**
   * Who quoted it, the instrument, and `at`, the market's own time for the snapshot. `stale` is true when the latest read
   * failed and this is the last good quote standing in: the chain and the ticket then say how old it is.
   */
  readonly source: {
    readonly name: string;
    readonly instrument: string;
    readonly url: string;
    readonly at: string;
    readonly stale: boolean;
  };
}

export type OutsideQuoteRead =
  { readonly kind: 'quoted'; readonly quote: OutsideOptionQuote } | { readonly kind: 'no_contract' } | { readonly kind: 'unread' };

export interface OptionQuoteSource {
  quote(terms: OptionContractTerms): Promise<OutsideQuoteRead>;
}

const DERIBIT = 'https://www.deribit.com/api/v2/public';
/** A quote moves by the second; the chain reads it again after thirty. */
const QUOTE_TTL_MS = 30_000;
/** A read that fails falls back to the last quote only while it is this fresh; older, the row shows unread. */
const QUOTE_STALE_MS = 5 * 60_000;
/** An instrument the market doesn't list is asked about again after ten minutes. */
const MISSING_TTL_MS = 10 * 60_000;
/**
 * At most this many ticker reads are in flight at once, across every reader: a first read of a 500-contract page queues
 * behind them instead of asking the market 500 times in one instant, so it stays inside the public rate and the page is
 * quoted whole.
 */
const DERIBIT_TICKER_READS_IN_FLIGHT = 8;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;
/** Deribit's coin-settled options, priced in the coin; every other underlying is read from its USDC-settled ones. */
const COIN_SETTLED = new Set(['BTC', 'ETH']);

const figure = z.string().regex(/^-?\d+(\.\d+)?$/);
const tickerBody = z.object({
  result: z.object({
    instrument_name: z.string(),
    timestamp: figure,
    best_bid_price: figure.nullish(),
    best_ask_price: figure.nullish(),
    mark_iv: figure.nullish(),
    open_interest: figure.nullish(),
    underlying_price: figure.nullish(),
    stats: z.object({ volume: figure.nullish() }).nullish(),
    greeks: z.object({ delta: figure.nullish() }).nullish(),
  }),
});
const errorBody = z.object({ error: z.object({ data: z.object({ reason: z.string() }).nullish() }) });

export function optionQuoteSource(
  source: OptionQuoteSourceName,
  deps: { fetch?: OutsideFetch; now?: () => number } = {},
): OptionQuoteSource | null {
  return source === 'deribit' ? deribitQuotes(deps) : null;
}

/** Deribit's instrument name for a contract: `BTC-29JAN27-55000-C`, or `SOL_USDC-29JAN27-200-C` off the coin-settled two. */
export function deribitInstrument(terms: OptionContractTerms): string {
  const day = terms.expiry.getUTCDate();
  const month = MONTHS[terms.expiry.getUTCMonth()];
  const year = String(terms.expiry.getUTCFullYear() % 100).padStart(2, '0');
  const strike = terms.strike.includes('.') ? terms.strike.replace(/\.?0+$/, '').replace('.', 'd') : terms.strike;
  const base = COIN_SETTLED.has(terms.underlying) ? terms.underlying : `${terms.underlying}_USDC`;
  return `${base}-${day}${month}${year}-${strike}-${terms.type === 'call' ? 'C' : 'P'}`;
}

/**
 * Deribit's public ticker, one read per contract: its best bid and ask, mark volatility, open interest, 24-hour volume and
 * delta, all from one snapshot. A coin-settled option's prices are in the coin, so they are turned into USD at the
 * underlying price of the same snapshot. Kept thirty seconds, so a desk full of readers costs the market one read each.
 */
export function deribitQuotes({
  fetch = outsideFetch,
  now = Date.now,
}: { fetch?: OutsideFetch; now?: () => number } = {}): OptionQuoteSource {
  const kept = new Map<string, { at: number; read: OutsideQuoteRead }>();
  const reading = new Map<string, Promise<OutsideQuoteRead>>();
  let inFlight = 0;
  const waiting: (() => void)[] = [];

  const load = async (instrument: string, coinSettled: boolean): Promise<OutsideQuoteRead> => {
    if (inFlight >= DERIBIT_TICKER_READS_IN_FLIGHT) await new Promise<void>((go) => waiting.push(go));
    else inFlight += 1;
    try {
      return await read(instrument, coinSettled);
    } finally {
      // The slot passes straight to the next waiting read, so the count never drops between them.
      const next = waiting.shift();
      if (next) next();
      else inFlight -= 1;
    }
  };

  const read = async (instrument: string, coinSettled: boolean): Promise<OutsideQuoteRead> => {
    let response: Response;
    let body: unknown;
    try {
      response = await fetch(`${DERIBIT}/ticker?instrument_name=${encodeURIComponent(instrument)}`, {
        method: 'GET',
        signal: AbortSignal.timeout(OUTSIDE_FETCH_MS),
      });
      body = parseJsonKeepingNumbers(await response.text());
    } catch {
      return { kind: 'unread' };
    }
    const refused = errorBody.safeParse(body);
    if (refused.success) return refused.data.error.data?.reason === 'instrument not found' ? { kind: 'no_contract' } : { kind: 'unread' };
    const parsed = tickerBody.safeParse(body);
    if (!response.ok || !parsed.success) return { kind: 'unread' };
    try {
      return quoted(parsed.data.result, instrument, coinSettled);
    } catch {
      // A figure the ledger's decimals can't carry is not shown rather than rounded through a float.
      return { kind: 'unread' };
    }
  };

  const quoted = (t: z.infer<typeof tickerBody>['result'], instrument: string, coinSettled: boolean): OutsideQuoteRead => {
    const underlying = t.underlying_price ?? null;
    const price = (value: string | null | undefined): string | null => {
      if (!value || /^0+(\.0+)?$/.test(value) || value.startsWith('-')) return null;
      if (!coinSettled) return cents(parseAmount(value));
      return underlying ? cents(mul(parseAmount(value), parseAmount(underlying))) : null;
    };
    const at = new Date(Number(t.timestamp)).toISOString();
    return {
      kind: 'quoted',
      quote: {
        bid: price(t.best_bid_price),
        ask: price(t.best_ask_price),
        iv: t.mark_iv && !t.mark_iv.startsWith('-') ? percentToRatio(t.mark_iv) : null,
        openInterest: unsigned(t.open_interest),
        volume: unsigned(t.stats?.volume),
        delta: t.greeks?.delta ? clampDecimals(t.greeks.delta, 5) : null,
        source: { name: 'Deribit', instrument, url: 'https://www.deribit.com/', at, stale: false },
      },
    };
  };

  return {
    quote(terms) {
      const instrument = deribitInstrument(terms);
      const held = kept.get(instrument);
      const ttl = held?.read.kind === 'no_contract' ? MISSING_TTL_MS : QUOTE_TTL_MS;
      if (held && now() - held.at < ttl) return Promise.resolve(held.read);
      const out = reading.get(instrument);
      if (out) return out;
      const next = load(instrument, COIN_SETTLED.has(terms.underlying))
        .then((read) => {
          // An unread answer is not kept: the next reader asks again.
          if (read.kind !== 'unread') kept.set(instrument, { at: now(), read });
          else if (held && now() - held.at < QUOTE_STALE_MS) return standIn(held.read);
          return read;
        })
        .finally(() => reading.delete(instrument));
      reading.set(instrument, next);
      return next;
    },
  };
}

/** The last good read, standing in for one that failed: a quote says it is stale, so its age is shown with it. */
function standIn(read: OutsideQuoteRead): OutsideQuoteRead {
  return read.kind === 'quoted' ? { kind: 'quoted', quote: { ...read.quote, source: { ...read.quote.source, stale: true } } } : read;
}

/** A scaled amount as dollars and cents, half up. */
function cents(amount: bigint): string {
  const unit = SCALE / 100n;
  const rounded = (amount + unit / 2n) / unit;
  return formatAmount(rounded * unit);
}

/** "75.73" percent as the ratio "0.7573". */
function percentToRatio(percent: string): string {
  return formatAmount(parseAmount(percent) / 100n);
}

function unsigned(value: string | null | undefined): string | null {
  return value && !value.startsWith('-') ? formatAmount(parseAmount(value)) : null;
}

function clampDecimals(value: string, places: number): string {
  const [whole, fraction = ''] = value.split('.');
  const cut = fraction.slice(0, places).replace(/0+$/, '');
  return cut ? `${whole}.${cut}` : (whole ?? '0');
}

export type OptionsDayVolume = z.infer<typeof optionsVolumeAnswer>;

export interface OptionsVolumeReader {
  dayVolume(asset: string): Promise<OptionsDayVolume>;
}

export const unsetOptionsVolume: OptionsVolumeReader = {
  dayVolume: () =>
    Promise.reject(
      new FactsError('No options quote source is set (TRADE_OPTIONS_QUOTE_SOURCE)', OPTIONS_VOLUME_SOURCE_UNSET, 'PRECONDITION_FAILED'),
    ),
};

export function optionsVolumeReader(
  source: OptionQuoteSourceName,
  deps: { fetch?: OutsideFetch; now?: () => number } = {},
): OptionsVolumeReader {
  return source === 'deribit' ? deribitDayVolume(deps) : unsetOptionsVolume;
}

/** Summaries are read again after five minutes; a failed read keeps the last one for up to an hour. */
const SUMMARY_TTL_MS = 5 * 60_000;
const SUMMARY_STALE_MS = 60 * 60_000;
const summaryBody = z.object({
  result: z.array(z.object({ base_currency: z.string(), volume: figure.nullish() })),
});

/**
 * Deribit's public book summaries: one read for its BTC options, one for ETH's and one for every USDC-settled option, each
 * row the last 24 hours' volume of one contract. A coin's day volume is the sum over its rows.
 */
export function deribitDayVolume({
  fetch = outsideFetch,
  now = Date.now,
}: { fetch?: OutsideFetch; now?: () => number } = {}): OptionsVolumeReader {
  const kept = new Map<string, { at: number; volumes: ReadonlyMap<string, bigint> }>();
  const reading = new Map<string, Promise<{ at: number; volumes: ReadonlyMap<string, bigint> }>>();

  const load = async (currency: string) => {
    let body: unknown;
    try {
      const response = await fetch(`${DERIBIT}/get_book_summary_by_currency?currency=${currency}&kind=option`, {
        method: 'GET',
        signal: AbortSignal.timeout(OUTSIDE_FETCH_MS),
      });
      if (!response.ok) throw new Error(`answered ${response.status}`);
      body = parseJsonKeepingNumbers(await response.text());
    } catch (err) {
      throw new FactsError(
        `Deribit could not be read: ${err instanceof Error ? err.message : String(err)}`,
        OPTIONS_VOLUME_UNAVAILABLE,
        'SERVICE_UNAVAILABLE',
      );
    }
    const parsed = summaryBody.safeParse(body);
    if (!parsed.success) throw new FactsError('Deribit answered no book summary', OPTIONS_VOLUME_UNAVAILABLE, 'SERVICE_UNAVAILABLE');
    const volumes = new Map<string, bigint>();
    for (const row of parsed.data.result) {
      const volume = row.volume && !row.volume.startsWith('-') ? parseAmount(row.volume) : 0n;
      volumes.set(row.base_currency, (volumes.get(row.base_currency) ?? 0n) + volume);
    }
    return { at: now(), volumes };
  };

  const summary = async (currency: string) => {
    const held = kept.get(currency);
    if (held && now() - held.at < SUMMARY_TTL_MS) return held;
    let out = reading.get(currency);
    if (!out) {
      out = load(currency).finally(() => reading.delete(currency));
      reading.set(currency, out);
    }
    try {
      const read = await out;
      kept.set(currency, read);
      return read;
    } catch (err) {
      if (held && now() - held.at < SUMMARY_STALE_MS) return held;
      throw err;
    }
  };

  return {
    async dayVolume(raw) {
      const asset = raw.trim();
      const currency = COIN_SETTLED.has(asset) ? asset : 'USDC';
      const read = await summary(currency);
      const volume = read.volumes.get(asset);
      const readAt = new Date(read.at).toISOString();
      const source = { name: 'Deribit', url: 'https://www.deribit.com/' };
      return volume === undefined
        ? { status: 'none', asset, readAt, source }
        : { status: 'known', asset, volume: formatAmount(volume), readAt, source };
    },
  };
}
