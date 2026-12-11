import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  readDecimal,
  readInteger,
  readLevels,
  readOptionalDecimal,
  unifiedSymbol,
  VenueCapabilityError,
  VenueUnavailableError,
  type BookSubscription,
  type MarketDataAdapter,
  type VenueBookDelta,
  type VenueBookSnapshot,
  type VenueDescriptor,
  type VenueMarket,
  type VenueTrade,
} from '@intafaced/venue-contracts';
import { AsyncFrameQueue, fetchHttpPort, webSocketStreamPort, type HttpPort, type StreamHandle, type StreamPort } from '../transport.js';
import { RateLimitGovernor, type RateLimitPolicy } from '../rate-limit.js';
import { observeStreamRoundTrip, REST_MEASUREMENT, VenueLatencyGrader, WS_MEASUREMENT } from '../latency.js';
import { assertPayoutGradeBook } from '../payout-grade.js';
import type { RestLatencyGrade, WsLatencyGrade } from '@intafaced/venue-contracts';

const VENUE: VenueDescriptor = {
  id: 'bybit-spot',
  displayName: 'Bybit Spot',
  kind: 'external-cex',
  sequencedDepth: true,
};

const REST_BASE = 'https://api.bybit.com';
const WS_BASE = 'wss://stream.bybit.com/v5/public/spot';

export const BYBIT_SPOT_RATE_LIMIT: RateLimitPolicy = {
  venueId: VENUE.id,
  capacity: 600,
  windowMs: 5_000,
};

/**
 * External: How long to stand down when Bybit says we are asking too often.
 *
 * TEN MINUTES, from the venue's own documentation: *"terminate all HTTP sessions
 * and wait for at least 10 minutes"*. Unlike Binance there is no `Retry-After`
 * to read, so there is nothing to parse and nothing to shorten it with.
 *
 * Erring long is the cheap direction. Ten minutes of a venue excluded and
 * reported costs us one venue's contribution to a median; coming back early
 * against an IP ban costs us the venue entirely, at the moment we are already in
 * trouble.
 */
export const BYBIT_IP_BACKOFF_MS = 600_000;

const RATE_LIMIT_RET_CODES = new Set([10_006, 10_018]);

const DEFAULT_FEE_BPS = { maker: 10, taker: 10 } as const;

/**
 * External: Spot's own ceiling on `limit`. Requests past it are rejected AFTER the request
 * has been counted against the IP limit, so a typo would cost us a slot and
 * return nothing — the same argument as Binance's cap.
 */
const MAX_DEPTH_LIMIT = 1_000;

const SNAPSHOT_BOOK_LIMIT_UNSET = 'venue.snapshot_book.limit_unset' as const;

class SnapshotBookLimitUnsetError extends Error {
  readonly code: typeof SNAPSHOT_BOOK_LIMIT_UNSET;

  constructor(code: typeof SNAPSHOT_BOOK_LIMIT_UNSET, message: string) {
    super(message);
    this.name = 'SnapshotBookLimitUnsetError';
    this.code = code;
  }
}

function publishedSnapshotLimit(limit: number | null | undefined): number | undefined {
  return typeof limit === 'number' && Number.isInteger(limit) && limit >= 1 ? limit : undefined;
}

const WS_DEPTH = 1_000;

const DEFAULT_HEARTBEAT_MS = 20_000;

export interface BybitSpotOptions {
  readonly http?: HttpPort;
  readonly stream?: StreamPort;
  readonly governor?: RateLimitGovernor;
  readonly grader?: VenueLatencyGrader;
  readonly wsGrader?: VenueLatencyGrader;
  readonly restBase?: string;
  readonly wsBase?: string;
  readonly clock?: () => number;
  readonly wsDepth?: 1_000;
  readonly heartbeatMs?: number;
}

export class BybitSpotMarketData implements MarketDataAdapter {
  readonly venue = VENUE;
  readonly governor: RateLimitGovernor;
  readonly grader: VenueLatencyGrader;
  readonly wsGrader: VenueLatencyGrader;

  readonly #http: HttpPort;
  readonly #stream: StreamPort;
  readonly #restBase: string;
  readonly #wsBase: string;
  readonly #clock: () => number;
  readonly #wsDepth: number;
  readonly #heartbeatMs: number;

  constructor(options: BybitSpotOptions = {}) {
    this.#http = options.http ?? fetchHttpPort();
    this.#restBase = options.restBase ?? REST_BASE;
    this.#wsBase = options.wsBase ?? WS_BASE;
    this.#clock = options.clock ?? Date.now;
    this.#wsDepth = options.wsDepth ?? WS_DEPTH;
    this.#heartbeatMs = options.heartbeatMs ?? DEFAULT_HEARTBEAT_MS;
    this.governor = options.governor ?? new RateLimitGovernor(BYBIT_SPOT_RATE_LIMIT, this.#clock());
    this.grader = options.grader ?? new VenueLatencyGrader(VENUE.id);
    if (this.grader.measurement !== REST_MEASUREMENT) {
      throw new Error(`${VENUE.id} grader must measure ${REST_MEASUREMENT}, got ${this.grader.measurement}`);
    }
    this.wsGrader = options.wsGrader ?? new VenueLatencyGrader(VENUE.id, { measurement: WS_MEASUREMENT });
    if (this.wsGrader.measurement !== WS_MEASUREMENT) {
      throw new Error(`${VENUE.id} wsGrader must measure ${WS_MEASUREMENT}, got ${this.wsGrader.measurement}`);
    }
    this.#stream = observeStreamRoundTrip(options.stream ?? webSocketStreamPort(), this.wsGrader, this.#clock);
  }

  latencyGrade(now: Date = new Date(this.#clock())): RestLatencyGrade {
    return this.grader.grade(now) as RestLatencyGrade;
  }

  streamLatencyGrade(now: Date = new Date(this.#clock())): WsLatencyGrade {
    return this.wsGrader.grade(now) as WsLatencyGrade;
  }

  async markets(): Promise<VenueMarket[]> {
    const result = await this.#get('/v5/market/instruments-info?category=spot');
    const list = (result as { list?: unknown }).list;
    if (!Array.isArray(list)) {
      throw new VenueUnavailableError(VENUE.id, 'malformed', 'instruments-info carried no list array');
    }

    const cursor = (result as { nextPageCursor?: unknown }).nextPageCursor;
    if (typeof cursor === 'string' && cursor.trim() !== '') {
      throw new VenueUnavailableError(
        VENUE.id,
        'malformed',
        `instruments-info returned a pagination cursor ("${cursor}") — spot is documented as unpaginated, so this ` +
          'market list is TRUNCATED. Refusing rather than reporting a page as the whole universe.',
      );
    }

    const observedAt = new Date(this.#clock());
    return list.map((raw) => this.#market(raw as Record<string, unknown>, observedAt));
  }

  async snapshotBook(symbol: string, limit?: number | null): Promise<VenueBookSnapshot> {
    const published = publishedSnapshotLimit(limit);
    if (published === undefined) {
      throw new SnapshotBookLimitUnsetError(
        SNAPSHOT_BOOK_LIMIT_UNSET,
        'snapshotBook limit is unset — caller must pass depth. Never invent 200.',
      );
    }
    const capped = Math.min(published, MAX_DEPTH_LIMIT);
    const result = (await this.#get(`/v5/market/orderbook?category=spot&symbol=${bybitSymbolOf(symbol)}&limit=${capped}`)) as Record<
      string,
      unknown
    >;

    return assertPayoutGradeBook({
      venueId: VENUE.id,
      symbol,
      bids: readLevels(result.b, 'bids', VENUE.id),
      asks: readLevels(result.a, 'asks', VENUE.id),
      sequence: readInteger(result.u, VENUE.id, 'orderbook.u'),
      sequenced: true,
      observedAt: new Date(this.#clock()),
    });
  }

  async streamBook(symbol: string): Promise<BookSubscription> {
    if (this.#wsDepth !== WS_DEPTH) {
      throw new VenueUnavailableError(
        VENUE.id,
        'not_ready',
        `streamBook needs the ${WS_DEPTH}-level stream: the REST snapshot's update id is numbered against it, ` +
          `so a ${this.#wsDepth}-level stream cannot be joined.`,
      );
    }
    const topic = `orderbook.${this.#wsDepth}.${bybitSymbolOf(symbol)}`;
    const { handle, stopHeartbeat } = await this.#subscribe(topic, 'streamBook');
    const queue = new AsyncFrameQueue<VenueBookDelta>();
    let snapshots = 0;

    void (async () => {
      try {
        for await (const raw of handle.messages) {
          const frame = raw as Record<string, unknown>;

          const refusal = subscribeRefusal(frame, topic);
          if (refusal) {
            queue.fail(new Error(refusedTopic(topic, refusal)));
            return;
          }
          if (frame.topic !== topic) continue;

          const data = frame.data;
          if (data === null || typeof data !== 'object' || Array.isArray(data)) {
            queue.fail(new Error(`${VENUE.id} ${topic}: frame carried no orderbook object`));
            return;
          }

          if (frame.type === 'snapshot') {
            snapshots += 1;
            if (snapshots === 1) continue;
            queue.fail(
              new Error(
                `${VENUE.id} ${topic}: the venue re-sent a full snapshot mid-stream (u=${String(
                  (data as Record<string, unknown>).u,
                )}) — its feed restarted and its update numbering is void. Failing the subscription so the ` +
                  'feed is stopped and reported, rather than reading the renumbered frames as already-applied ' +
                  'and serving a frozen book that still reports itself live.',
              ),
            );
            return;
          }
          if (frame.type !== 'delta') continue;

          const book = data as Record<string, unknown>;
          const sequence = readInteger(book.u, VENUE.id, 'orderbook.u');
          queue.push({
            venueId: VENUE.id,
            symbol,
            sequence: { firstSequence: sequence, lastSequence: sequence },
            bids: wireLevels(book.b, 'bids'),
            asks: wireLevels(book.a, 'asks'),
            observedAt: new Date(this.#clock()),
          });
        }
        queue.close();
      } catch (error) {
        queue.fail(error instanceof Error ? error : new Error(String(error)));
      } finally {
        stopHeartbeat();
      }
    })();

    return {
      deltas: queue,
      close: async () => {
        stopHeartbeat();
        queue.close();
        await handle.close();
      },
    };
  }

  async streamTrades(symbol: string): Promise<{ trades: AsyncIterable<VenueTrade>; close(): Promise<void> }> {
    const topic = `publicTrade.${bybitSymbolOf(symbol)}`;
    const { handle, stopHeartbeat } = await this.#subscribe(topic, 'streamTrades');
    const queue = new AsyncFrameQueue<VenueTrade>();

    void (async () => {
      try {
        for await (const raw of handle.messages) {
          const frame = raw as Record<string, unknown>;

          const refusal = subscribeRefusal(frame, topic);
          if (refusal) {
            queue.fail(new Error(refusedTopic(topic, refusal)));
            return;
          }
          if (frame.topic !== topic) continue;
          if (!Array.isArray(frame.data)) {
            queue.fail(new Error(`${VENUE.id} ${topic}: frame carried no trade array`));
            return;
          }

          for (const entry of frame.data as Record<string, unknown>[]) {
            queue.push({
              venueId: VENUE.id,
              symbol,
              tradeId: entry.i === undefined || entry.i === null ? null : String(entry.i),
              price: readDecimal(entry.p, VENUE.id, 'trade.price'),
              amount: readDecimal(entry.v, VENUE.id, 'trade.size'),
              takerSide: takerSideOf(entry.S),
              tradedAt: new Date(readInteger(entry.T, VENUE.id, 'trade.time')),
              observedAt: new Date(this.#clock()),
            });
          }
        }
        queue.close();
      } catch (error) {
        queue.fail(error instanceof Error ? error : new Error(String(error)));
      } finally {
        stopHeartbeat();
      }
    })();

    return {
      trades: queue,
      close: async () => {
        stopHeartbeat();
        queue.close();
        await handle.close();
      },
    };
  }

  async #subscribe(topic: string, operation: string): Promise<{ handle: StreamHandle; stopHeartbeat: () => void }> {
    const handle = await this.#stream.open(this.#wsBase);
    const send = handle.send?.bind(handle);
    if (!send) {
      await handle.close();
      throw new VenueCapabilityError(
        VENUE.id,
        operation,
        `${VENUE.id}.${operation} needs a StreamPort that can SEND: this venue subscribes by message ` +
          `({"op":"subscribe","args":["${topic}"]}), not by URL. The transport supplied is receive-only, and a ` +
          'socket opened without a subscription is open, healthy and permanently silent — which is ' +
          'indistinguishable from a quiet market. Refusing instead.',
      );
    }

    await send({ op: 'subscribe', args: [topic] });

    let timer: ReturnType<typeof setInterval> | null = null;
    if (this.#heartbeatMs > 0) {
      timer = setInterval(() => void send({ op: 'ping' }).catch(() => undefined), this.#heartbeatMs);
      (timer as { unref?: () => void }).unref?.();
    }

    return {
      handle,
      stopHeartbeat: () => {
        if (timer) clearInterval(timer);
        timer = null;
      },
    };
  }

  async #get(path: string): Promise<unknown> {
    const now = this.#clock();
    const decision = this.governor.tryAcquire(1, now);
    if (!decision.admitted) {
      throw new VenueUnavailableError(VENUE.id, 'rate_limited', `${decision.detail} (retry in ${decision.retryAfterMs}ms)`);
    }

    const started = this.#clock();
    let response;
    try {
      response = await this.#http.get(`${this.#restBase}${path}`);
    } catch (error) {
      this.grader.observe({ roundTripMs: this.#clock() - started, outcome: 'error', at: new Date(this.#clock()) });
      throw new VenueUnavailableError(VENUE.id, 'unreachable', `GET ${path} failed: ${String(error)}`);
    }

    const roundTripMs = this.#clock() - started;

    if (response.status === 403 || response.status === 429) {
      this.#backOff(`HTTP ${response.status}`, roundTripMs);
      throw new VenueUnavailableError(
        VENUE.id,
        'rate_limited',
        `${VENUE.id} answered ${response.status} (access too frequent); backing off for ${BYBIT_IP_BACKOFF_MS}ms — ` +
          'the venue publishes no Retry-After, so this is its documented ten-minute floor, not a guess.',
      );
    }

    if (response.status < 200 || response.status >= 300 || response.body === null) {
      this.grader.observe({ roundTripMs, outcome: 'error', at: new Date(this.#clock()) });
      throw new VenueUnavailableError(VENUE.id, 'unreachable', `GET ${path} answered ${response.status}`);
    }

    const body = response.body as Record<string, unknown>;
    if (typeof body.retCode !== 'number') {
      this.grader.observe({ roundTripMs, outcome: 'error', at: new Date(this.#clock()) });
      throw new VenueUnavailableError(VENUE.id, 'malformed', `GET ${path} answered 200 with no numeric retCode`);
    }

    const retCode = body.retCode;
    const retMsg = typeof body.retMsg === 'string' ? body.retMsg : '';

    if (retCode !== 0) {
      if (RATE_LIMIT_RET_CODES.has(retCode)) {
        this.#backOff(`retCode ${retCode}`, roundTripMs);
        throw new VenueUnavailableError(
          VENUE.id,
          'rate_limited',
          `${VENUE.id} answered retCode ${retCode} (${retMsg}) inside an HTTP 200; backing off for ${BYBIT_IP_BACKOFF_MS}ms`,
        );
      }

      this.grader.observe({ roundTripMs, outcome: 'reject', at: new Date(this.#clock()) });
      throw new VenueUnavailableError(
        VENUE.id,
        'not_ready',
        `GET ${path} refused: retCode ${retCode} (${retMsg || 'no message'}) — the venue declined this request. ` +
          'Most often an unknown or delisted symbol; never treated as an empty book.',
      );
    }

    const result = body.result;
    if (result === null || typeof result !== 'object') {
      this.grader.observe({ roundTripMs, outcome: 'error', at: new Date(this.#clock()) });
      throw new VenueUnavailableError(VENUE.id, 'malformed', `GET ${path} answered retCode 0 with no result object`);
    }

    this.grader.observe({ roundTripMs, outcome: 'ok', at: new Date(this.#clock()) });
    return result;
  }

  #backOff(reason: string, roundTripMs: number): void {
    this.governor.observeVenueBackoff(BYBIT_IP_BACKOFF_MS, reason, this.#clock());
    this.grader.observe({ roundTripMs, outcome: 'reject', at: new Date(this.#clock()) });
  }

  #market(raw: Record<string, unknown>, observedAt: Date): VenueMarket {
    const base = String(raw.baseCoin ?? '');
    const quote = String(raw.quoteCoin ?? '');
    const lot = (raw.lotSizeFilter ?? {}) as Record<string, unknown>;
    const price = (raw.priceFilter ?? {}) as Record<string, unknown>;

    return {
      venueId: VENUE.id,
      symbol: unifiedSymbol(base, quote),
      venueSymbol: String(raw.symbol ?? ''),
      type: 'spot',
      base: base.toUpperCase(),
      quote: quote.toUpperCase(),
      settle: null,
      active: raw.status === 'Trading',
      contractSize: null,
      expiry: null,
      precision: {
        price: readOptionalDecimal(price.tickSize, VENUE.id, 'priceFilter.tickSize') ?? parseAmount('0.00000001'),
        amount: readOptionalDecimal(lot.basePrecision, VENUE.id, 'lotSizeFilter.basePrecision') ?? parseAmount('0.00000001'),
      },
      limits: {
        minAmount: readOptionalDecimal(lot.minOrderQty, VENUE.id, 'lotSizeFilter.minOrderQty') ?? 0n,
        maxAmount:
          readOptionalDecimal(lot.maxLimitOrderQty, VENUE.id, 'lotSizeFilter.maxLimitOrderQty') ??
          readOptionalDecimal(lot.maxOrderQty, VENUE.id, 'lotSizeFilter.maxOrderQty'),
        minCost: readOptionalDecimal(lot.minOrderAmt, VENUE.id, 'lotSizeFilter.minOrderAmt') ?? 0n,
        maxLeverageBps: null,
      },
      fees: { makerBps: DEFAULT_FEE_BPS.maker, takerBps: DEFAULT_FEE_BPS.taker, indicative: true },
      observedAt,
    };
  }
}

export { BybitSpotTrade, mapBybitSpotOrder, signBybitV5 } from './bybit-spot-trade.js';
export { BybitSpotAccount, mapBybitSpotCoins } from './bybit-spot-account.js';

/**
 * `BTC/USDT` → `BTCUSDT`. The venue's spelling is used when talking TO it, and
 * nowhere else.
 *
 * Identical to Binance's transformation today, and duplicated on purpose rather
 * than shared: which characters a venue's own spelling drops is a fact about
 * that venue, and a shared helper would make one venue's rename silently rewrite
 * every request we send to the other.
 */
export function bybitSymbolOf(unified: string): string {
  return unified.replace(/[/:]/g, '').toUpperCase();
}

export function takerSideOf(raw: unknown): 'buy' | 'sell' | null {
  if (raw === 'Buy') return 'buy';
  if (raw === 'Sell') return 'sell';
  return null;
}

export function subscribeRefusal(frame: Record<string, unknown>, topic: string): string | null {
  if (frame.success === false) {
    const message = typeof frame.ret_msg === 'string' && frame.ret_msg ? frame.ret_msg : 'subscribe refused with no message';
    return message;
  }

  const data = frame.data;
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return null;
  const failTopics = (data as { failTopics?: unknown }).failTopics;
  if (!Array.isArray(failTopics)) return null;
  return failTopics.map(String).includes(topic) ? `venue listed ${topic} in failTopics` : null;
}

function refusedTopic(topic: string, reason: string): string {
  return (
    `${VENUE.id} refused the subscription to ${topic}: ${reason}. Failing rather than holding a silent socket ` +
    'open — an unsubscribed connection is indistinguishable from a market with no activity.'
  );
}

function wireLevels(raw: unknown, side: 'bids' | 'asks'): (readonly [string, string])[] {
  if (!Array.isArray(raw)) {
    throw new VenueUnavailableError(VENUE.id, 'malformed', `orderbook delta ${side} is not an array`);
  }
  return raw.map((level) => {
    if (!Array.isArray(level) || level.length < 2) {
      throw new VenueUnavailableError(VENUE.id, 'malformed', `orderbook delta ${side} carries a malformed level`);
    }
    const price = readDecimal(level[0], VENUE.id, `${side}.price`);
    const quantity = readDecimal(level[1], VENUE.id, `${side}.quantity`);
    return [formatAmount(price), formatAmount(quantity)] as const;
  });
}
