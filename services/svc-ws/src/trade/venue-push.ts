import { isRecord } from '@intafaced/contracts/guards';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import type { HubLogger } from '../depth/hub.js';
import { isEngineMarketUuid } from '../venue-source.js';
import type { StoredPrint, VenueTradesStatus } from './hub.js';

/**
 * THE VENUE'S TRADES, PUSHED.
 *
 * A venue market's public prints reach svc-ws as svc-trade hears them: one server-sent-events stream per watched market
 * (`GET /api/v1/venue/public-trades/stream`), its first event the newest prints held then, each later one the prints made
 * since, oldest first. Each print goes to the trade hub the moment it lands, so a desk's tape follows the venue with no
 * read on a timer; every tester watching a market shares its one stream.
 *
 * A print the stream told before (a stream opened again sends the newest held again) is dropped by its trade id, and
 * each kept one is numbered for the hub (`sequence`, rising per market), carrying the venue's own `tradeId`.
 *
 * What the hub is told about the push, so a browser can tell a quiet market from a dead push:
 *   · the stream's first event: `trades.live`, after its prints.
 *   · an `event: refusal`, a stream that breaks, ends or goes silent, svc-trade down, or a venue that sends its trades
 *     only when read (501): `trades.unavailable`. The stream is opened again after `retryMs` (a 501 after
 *     `RECHECK_MS`).
 *   · `404 trade.user_venue_off` or `422 not_offered` (the door off, or a market the venue does not list: our own
 *     engine's tape, from the bus): nothing; asked again after `RECHECK_MS`.
 */

export interface VenueTradesSink {
  /** New prints on a market, oldest first. */
  prints(marketId: string, prints: readonly StoredPrint[]): void;
  status(marketId: string, code: VenueTradesStatus): void;
}

export interface VenueTradesPushOptions {
  readonly tradeUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  /** After a stream breaks, it is opened again no sooner than this. */
  readonly retryMs?: number;
  /** A stream that sends nothing, not even svc-trade's 15 s keepalive, for this long is treated as broken. */
  readonly silentMs?: number;
  readonly log: HubLogger;
}

/** How long a market with no venue push (our engine's, or a venue that sends trades only when read) waits to ask again. */
const RECHECK_MS = 30_000;
const RETRY_MS = 1_000;
const SILENT_MS = 40_000;
/** How many trade ids a market keeps to drop a print told twice: more than a stream's first event sends. */
const SEEN_KEPT = 200;
const VENUE_DOOR_OFF = 'trade.user_venue_off';
const DECIMAL = /^\d+(\.\d+)?$/;

interface Stream {
  abort: AbortController | null;
  retry: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

/** One print of svc-trade's stream as the hub keeps it, or null when it does not read as one. */
function printOf(marketId: string, sequence: number, raw: unknown): StoredPrint | null {
  if (!isRecord(raw)) return null;
  const { tradeId, price, amount, takerSide, tradedAt } = raw;
  if (typeof tradeId !== 'string' || tradeId === '' || typeof tradedAt !== 'string' || Number.isNaN(Date.parse(tradedAt))) return null;
  if (typeof price !== 'string' || !DECIMAL.test(price) || typeof amount !== 'string' || !DECIMAL.test(amount)) return null;
  const print = { type: 'trade' as const, marketId, sequence, price, quantity: amount, ts: tradedAt, kind: 'unknown' as const, tradeId };
  return takerSide === 'buy' || takerSide === 'sell' ? { ...print, side: takerSide } : print;
}

export class VenueTradesPush {
  readonly #options: VenueTradesPushOptions;
  readonly #sink: VenueTradesSink;
  readonly #streams = new Map<string, Stream>();
  /** Per market, while watched: the trade ids told, oldest first, and the last sequence given. */
  readonly #seen = new Map<string, { ids: string[]; known: Set<string>; sequence: number }>();

  constructor(options: VenueTradesPushOptions, sink: VenueTradesSink) {
    this.#options = options;
    this.#sink = sink;
  }

  /** Watch exactly these markets: a stream opens for each new one and closes for each one no longer watched. */
  want(markets: readonly string[]): void {
    const wanted = new Set(markets.filter((m) => !isEngineMarketUuid(m)));
    for (const [marketId, s] of this.#streams) if (!wanted.has(marketId)) this.#close(marketId, s);
    for (const marketId of wanted) {
      if (this.#streams.has(marketId)) continue;
      const s: Stream = { abort: null, retry: null, closed: false };
      this.#streams.set(marketId, s);
      void this.#open(marketId, s);
    }
  }

  stop(): void {
    for (const [marketId, s] of this.#streams) this.#close(marketId, s);
  }

  #close(marketId: string, s: Stream): void {
    s.closed = true;
    if (s.retry) clearTimeout(s.retry);
    s.abort?.abort();
    this.#streams.delete(marketId);
    this.#seen.delete(marketId);
  }

  #again(marketId: string, s: Stream, ms: number): void {
    if (s.closed) return;
    s.retry = setTimeout(() => {
      s.retry = null;
      void this.#open(marketId, s);
    }, ms);
    s.retry.unref?.();
  }

  /** The prints of one event not told before, numbered. */
  #fresh(marketId: string, rows: readonly unknown[]): StoredPrint[] {
    let seen = this.#seen.get(marketId);
    if (!seen) {
      seen = { ids: [], known: new Set(), sequence: 0 };
      this.#seen.set(marketId, seen);
    }
    const out: StoredPrint[] = [];
    for (const raw of rows) {
      const print = printOf(marketId, seen.sequence + 1, raw);
      const tradeId = print?.tradeId;
      if (!print || tradeId === undefined || seen.known.has(tradeId)) continue;
      seen.sequence += 1;
      seen.known.add(tradeId);
      seen.ids.push(tradeId);
      out.push(print);
    }
    for (const gone of seen.ids.splice(0, Math.max(0, seen.ids.length - SEEN_KEPT))) seen.known.delete(gone);
    return out;
  }

  async #open(marketId: string, s: Stream): Promise<void> {
    if (s.closed) return;
    const doFetch = this.#options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const url = `${this.#options.tradeUrl.replace(/\/+$/, '')}/api/v1/venue/public-trades/stream?symbol=${encodeURIComponent(marketId)}`;
    const abort = new AbortController();
    s.abort = abort;
    let silence: ReturnType<typeof setTimeout> | null = null;
    const heard = () => {
      if (silence) clearTimeout(silence);
      silence = setTimeout(() => abort.abort(new Error('the stream went silent')), this.#options.silentMs ?? SILENT_MS);
      silence.unref?.();
    };
    let wait = this.#options.retryMs ?? RETRY_MS;
    try {
      const response = await doFetch(url, { headers: { accept: 'text/event-stream' }, signal: abort.signal });
      if (!response.ok || !response.body) {
        const body: unknown = await response.json().catch(() => null);
        const code = isRecord(body) ? body.intafacedCode : undefined;
        const refusal = isRecord(body) && isRecord(body.refusal) ? body.refusal.code : undefined;
        if ((response.status === 404 && code === VENUE_DOOR_OFF) || (response.status === 422 && refusal === 'not_offered')) {
          this.#again(marketId, s, RECHECK_MS);
          return;
        }
        if (response.status === 501) wait = RECHECK_MS;
        throw new Error(`svc-trade's trades stream answered ${response.status}${typeof code === 'string' ? ` ${code}` : ''}`);
      }
      heard();
      await readServerEvents(
        response.body,
        (event) => {
          if (s.closed) return;
          if (event.event === 'refusal') {
            this.#sink.status(marketId, 'trades.unavailable');
            return;
          }
          let rows: unknown;
          try {
            const body: unknown = JSON.parse(event.data);
            rows = isRecord(body) ? body.value : undefined;
          } catch {
            rows = undefined;
          }
          if (!Array.isArray(rows)) {
            abort.abort(new Error(`${marketId}: a trades event is not { value: [...] }`));
            return;
          }
          const fresh = this.#fresh(marketId, rows);
          if (fresh.length > 0) this.#sink.prints(marketId, fresh);
          this.#sink.status(marketId, 'trades.live');
        },
        heard,
      );
      throw new Error(`${marketId}: svc-trade closed the trades stream`);
    } catch (err) {
      if (s.closed) return;
      const reason = abort.signal.aborted && abort.signal.reason instanceof Error ? abort.signal.reason : err;
      this.#options.log.warn(
        { marketId, err: reason instanceof Error ? reason.message : String(reason) },
        'ws: venue trades stream broke; the tape is polled until it opens again',
      );
      this.#sink.status(marketId, 'trades.unavailable');
      this.#again(marketId, s, wait);
    } finally {
      if (silence) clearTimeout(silence);
    }
  }
}
