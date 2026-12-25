import { isRecord } from '@intafaced/contracts/guards';
import type { DepthSnapshot, WireLevel } from '@intafaced/market-data';
import { DepthNoBookError, DepthSourceError, type DepthSource } from './depth/source.js';
import type { HubLogger } from './depth/hub.js';
import type { MarketRegistry } from './depth/registry.js';
import { MuxSourceError, parseTicker, type CandleSource, type MarketDirectory, type RawTicker, type TickerSource } from './mux/sources.js';
import type { WireCandle } from './mux/candle-hub.js';

const VENUE_DOOR_OFF = 'trade.user_venue_off';
const DECIMAL = /^-?\d+(\.\d+)?$/;
const ENGINE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isEngineMarketUuid(marketId: string): boolean {
  return ENGINE_UUID.test(marketId);
}

export interface VenueFeedOptions {
  readonly tradeUrl: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof globalThis.fetch;
  readonly log?: HubLogger;
}

type ProbeResult =
  { readonly kind: 'door_off' } | { readonly kind: 'not_offered' } | { readonly kind: 'ok'; readonly body: Record<string, unknown> };

const objOf = (value: unknown): Record<string, unknown> | null => (isRecord(value) ? value : null);

async function probeVenue(options: VenueFeedOptions, path: string): Promise<ProbeResult> {
  const url = `${options.tradeUrl.replace(/\/+$/, '')}${path}`;
  const doFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  let response: Response;
  try {
    response = await doFetch(url, { signal: AbortSignal.timeout(options.timeoutMs ?? 5_000) });
  } catch (err) {
    throw new DepthSourceError(`svc-trade venue feed unreachable: ${err instanceof Error ? err.message : String(err)}`, null);
  }
  const rawBody: unknown = await response.json().catch(() => null);
  const body = objOf(rawBody);
  const code = body?.intafacedCode;
  const refusalCode = objOf(body?.refusal)?.code;
  if (response.status === 404 && code === VENUE_DOOR_OFF) return { kind: 'door_off' };
  if (response.status === 422 && refusalCode === 'not_offered') return { kind: 'not_offered' };
  if (!response.ok) throw new DepthSourceError(`svc-trade venue feed answered ${response.status} for ${path}`, response.status);
  if (body === null) {
    throw new DepthSourceError(`svc-trade venue feed returned malformed JSON for ${path}`, null);
  }
  return { kind: 'ok', body };
}

function parseVenueLevels(raw: unknown, side: string, marketId: string): WireLevel[] {
  if (!Array.isArray(raw)) throw new DepthSourceError(`${marketId}: venue ${side} is not an array`, null);
  return raw.map((level): WireLevel => {
    const obj = objOf(level);
    if (!obj) {
      throw new DepthSourceError(`${marketId}: venue ${side} level is not an object`, null);
    }
    const { price, amount } = obj;
    if (typeof price !== 'string' || typeof amount !== 'string' || !DECIMAL.test(price) || !DECIMAL.test(amount)) {
      throw new DepthSourceError(`${marketId}: venue ${side} level is not decimal strings`, null);
    }
    return [price, amount];
  });
}

export function venueDepthSnapshot(marketId: string, body: Record<string, unknown>): DepthSnapshot {
  const val = objOf(body.value);
  if (!val) throw new DepthNoBookError(marketId);
  if (typeof val.sequence !== 'number' || !Number.isInteger(val.sequence)) {
    throw new DepthSourceError(`${marketId}: venue depth carries no integer sequence`, null);
  }
  return {
    type: 'snapshot',
    marketId,
    sequence: val.sequence,
    bids: parseVenueLevels(val.bids, 'bids', marketId),
    asks: parseVenueLevels(val.asks, 'asks', marketId),
  };
}

export class VenueMarketRegistry implements MarketRegistry {
  constructor(private readonly options: VenueFeedOptions) {}

  async markets(): Promise<readonly string[]> {
    const res = await probeVenue(this.options, '/api/v1/venue/market-states');
    if (res.kind !== 'ok') return [];
    const list = objOf(res.body.value)?.markets;
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const row of list) {
      const symbol = objOf(row)?.symbol;
      if (typeof symbol === 'string' && symbol !== '') out.push(symbol);
    }
    return out;
  }
}

export class VenueDepthSource implements DepthSource {
  constructor(private readonly options: VenueFeedOptions) {}

  async markets(): Promise<readonly string[]> {
    return new VenueMarketRegistry(this.options).markets();
  }

  async snapshot(marketId: string, limit: number): Promise<DepthSnapshot> {
    if (isEngineMarketUuid(marketId)) throw new DepthNoBookError(marketId);
    const res = await probeVenue(
      this.options,
      `/api/v1/venue/public-book?symbol=${encodeURIComponent(marketId)}&depth=${Math.min(Math.max(1, limit), 50)}`,
    );
    if (res.kind === 'door_off') throw new DepthSourceError(`${marketId}: the venue door is off`, null);
    if (res.kind !== 'ok') throw new DepthNoBookError(marketId);
    return venueDepthSnapshot(marketId, res.body);
  }
}

export const VENUE_DIRECTORY_KEEP_MS = 30_000;
// A market the list doesn't know may have been listed since: a forced read, at most once a second.
export const VENUE_DIRECTORY_MISS_MS = 1_000;
export const VENUE_DIRECTORY_BACKOFF_BASE_MS = 5_000;
export const VENUE_DIRECTORY_BACKOFF_MAX_MS = 60_000;
const VENUE_DIRECTORY_BACKOFF_FACTOR = 3;

export class VenueOrEngineMarketDirectory implements MarketDirectory {
  readonly #bySymbol = new Map<string, string>();
  readonly #byId = new Map<string, string>();
  #venueOn = false;
  #refreshedAt: number | null = null;
  #venueInFlight: Promise<void> | null = null;
  #venueFailures = 0;
  #venueRetryAt = 0;

  constructor(
    private readonly engine: MarketDirectory,
    private readonly options: VenueFeedOptions & { readonly now?: () => number },
  ) {}

  idForSymbol(symbol: string): string | null {
    if (this.#venueOn) {
      const found = this.#bySymbol.get(symbol) ?? this.#bySymbol.get(symbol.replace('/', '-'));
      if (found !== undefined) return found;
    }
    return this.engine.idForSymbol(symbol);
  }

  symbolFor(id: string): string | null {
    if (this.#venueOn) {
      const found = this.#byId.get(id);
      if (found !== undefined) return found;
    }
    return this.engine.symbolFor(id);
  }

  async refresh(force = false): Promise<void> {
    const now = (this.options.now ?? Date.now)();
    const keepMs = force ? VENUE_DIRECTORY_MISS_MS : VENUE_DIRECTORY_KEEP_MS;
    const venueFresh = this.#refreshedAt !== null && now - this.#refreshedAt < keepMs;
    const inBackoff = now < this.#venueRetryAt;
    if (!venueFresh && !inBackoff) {
      if (!this.#venueInFlight) {
        this.#venueInFlight = this.#refreshVenue(now).finally(() => {
          this.#venueInFlight = null;
        });
      }
      await this.#venueInFlight;
    }
    if (this.#venueOn && !force) return;
    try {
      await this.engine.refresh(force);
    } catch (err) {
      this.options.log?.warn({ err: String(err) }, 'ws: engine market directory refresh failed');
    }
  }

  async #refreshVenue(startedAt: number): Promise<void> {
    try {
      const res = await probeVenue(this.options, '/api/v1/venue/market-states');
      if (res.kind === 'door_off') {
        this.#venueOn = false;
        this.#bySymbol.clear();
        this.#byId.clear();
        this.#venueFailures = 0;
        this.#venueRetryAt = 0;
        this.#refreshedAt = startedAt;
        return;
      }
      if (res.kind === 'ok') {
        const list = objOf(res.body.value)?.markets;
        if (Array.isArray(list)) {
          this.#bySymbol.clear();
          this.#byId.clear();
          for (const row of list) {
            const m = objOf(row);
            if (!m || typeof m.symbol !== 'string' || m.symbol === '') continue;
            this.#bySymbol.set(m.symbol, m.symbol);
            this.#byId.set(m.symbol, m.symbol);
            if (typeof m.baseAsset === 'string' && typeof m.quoteAsset === 'string') {
              this.#bySymbol.set(`${m.baseAsset}/${m.quoteAsset}`, m.symbol);
            }
          }
          this.#venueOn = true;
          this.#venueFailures = 0;
          this.#venueRetryAt = 0;
          this.#refreshedAt = startedAt;
        }
      }
    } catch (err) {
      this.#venueFailures += 1;
      const delayMs = Math.min(
        VENUE_DIRECTORY_BACKOFF_MAX_MS,
        VENUE_DIRECTORY_BACKOFF_BASE_MS * VENUE_DIRECTORY_BACKOFF_FACTOR ** (this.#venueFailures - 1),
      );
      this.#venueRetryAt = (this.options.now ?? Date.now)() + delayMs;
      this.options.log?.warn({ err: String(err), retryInMs: delayMs }, 'ws: venue market directory refresh failed');
    }
  }
}

export const VENUE_TICKERS_KEEP_MS = 900;

export class VenueOrEngineTickerSource implements TickerSource {
  #kept: { at: number; rows: readonly RawTicker[] } | null = null;

  constructor(
    private readonly engine: TickerSource,
    private readonly options: VenueFeedOptions & { readonly now?: () => number },
  ) {}

  async fetch(): Promise<readonly RawTicker[]> {
    const now = (this.options.now ?? Date.now)();
    if (this.#kept && now - this.#kept.at < VENUE_TICKERS_KEEP_MS) return this.#kept.rows;
    this.#kept = null;
    const rows = await this.readVenue();
    if (rows !== null) this.#kept = { at: now, rows };
    return rows ?? this.engine.fetch();
  }

  private async readVenue(): Promise<readonly RawTicker[] | null> {
    let res: ProbeResult;
    try {
      res = await probeVenue(this.options, '/api/v1/venue/tickers');
    } catch (err) {
      throw new MuxSourceError(err instanceof Error ? err.message : String(err), err instanceof DepthSourceError ? err.status : null);
    }
    if (res.kind === 'door_off') return null;
    if (res.kind !== 'ok') throw new MuxSourceError('venue tickers unavailable', null);
    const map = objOf(res.body.value);
    if (map === null) {
      throw new MuxSourceError('venue ticker map is not an object', null);
    }
    const out: RawTicker[] = [];
    for (const [key, value] of Object.entries(map)) {
      const row = parseTicker(key, value);
      if (row !== null) out.push(row);
    }
    return out;
  }
}

export class VenueOrEngineCandleSource implements CandleSource {
  constructor(
    private readonly engine: CandleSource,
    private readonly options: VenueFeedOptions,
  ) {}

  async latest(...args: Parameters<CandleSource['latest']>): Promise<readonly WireCandle[]> {
    const [symbol, interval, sinceMs, limit] = args;
    const path = `/api/v1/venue/chart-candles?symbol=${encodeURIComponent(symbol)}&interval=${interval}&since=${encodeURIComponent(new Date(Math.max(0, Math.floor(sinceMs))).toISOString())}&limit=${limit}`;
    let res: ProbeResult;
    try {
      res = await probeVenue(this.options, path);
    } catch (err) {
      throw new MuxSourceError(err instanceof Error ? err.message : String(err), err instanceof DepthSourceError ? err.status : null);
    }
    if (res.kind === 'door_off') return this.engine.latest(symbol, interval, sinceMs, limit);
    if (res.kind !== 'ok') throw new MuxSourceError(`venue candles not offered for ${symbol}`, 422);
    const rows = res.body.value;
    if (!Array.isArray(rows)) throw new MuxSourceError('venue candles answer is not a list', null);
    const out: WireCandle[] = [];
    for (const row of rows) {
      const c = objOf(row);
      if (!c) continue;
      const t = typeof c.openAt === 'string' ? Date.parse(c.openAt) : Number.NaN;
      if (!Number.isSafeInteger(t) || t < 0) continue;
      if (
        typeof c.openPrice !== 'string' ||
        typeof c.highPrice !== 'string' ||
        typeof c.lowPrice !== 'string' ||
        typeof c.closePrice !== 'string' ||
        typeof c.baseVolume !== 'string' ||
        !DECIMAL.test(c.openPrice) ||
        !DECIMAL.test(c.highPrice) ||
        !DECIMAL.test(c.lowPrice) ||
        !DECIMAL.test(c.closePrice) ||
        !DECIMAL.test(c.baseVolume)
      ) {
        continue;
      }
      out.push({ t, o: c.openPrice, h: c.highPrice, l: c.lowPrice, c: c.closePrice, v: c.baseVolume });
    }
    return out;
  }
}
