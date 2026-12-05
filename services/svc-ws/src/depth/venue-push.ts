import { isRecord } from '@intafaced/contracts/guards';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import type { DepthSnapshot } from '@intafaced/market-data';
import { isEngineMarketUuid, venueDepthSnapshot } from '../venue-source.js';
import type { HubLogger } from './hub.js';
import { DepthNoBookError, DepthSourceError } from './source.js';

/**
 * THE VENUE'S BOOK, PUSHED.
 *
 * A venue market's book reaches svc-ws as svc-trade hears it move: one server-sent-events stream per watched market
 * (`GET /api/v1/venue/public-book/stream`), each event the whole book now, handed to the hub the moment it lands. The
 * desk bench measured the old way, a read of `/api/v1/venue/public-book` every 250 ms, at 110 to 210 ms from the venue's
 * move to a subscriber's frame; the poll set that floor, so nothing here reads the venue's book on a timer.
 *
 * Which way a market's book comes is svc-trade's answer to opening its stream:
 *   · events: `push`. Each is ingested at once; the poller's tick only repeats the newest to the hub for its lag repair.
 *   · `404 trade.user_venue_off` or `422 not_offered`: the venue door is off or the venue does not list it, so the book
 *     is our own engine's, read as before (`engine`). The stream is asked again after `ENGINE_RECHECK_MS`.
 *   · anything else (svc-trade down, a venue that sends its book only when read, an `event: refusal`, a stream that
 *     breaks or goes silent): `down`, told to the hub as the book being unavailable (never a fall back to our own
 *     book), and opened again after `retryMs`. Its first event is the whole book again.
 */

export type VenuePushMode = 'opening' | 'push' | 'engine' | 'down';

export interface VenuePushSink {
  /** A book heard from the venue: ingest it now. */
  book(snapshot: DepthSnapshot): void;
  /** The venue's book is unavailable for this market until the next `book`. A `DepthNoBookError` is honest absence. */
  down(marketId: string, err: Error): void;
}

export interface VenueBookPushOptions {
  readonly tradeUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  /** After a stream breaks, it is opened again no sooner than this. */
  readonly retryMs?: number;
  /** A stream that sends nothing, not even svc-trade's 15 s keepalive, for this long is treated as broken. */
  readonly silentMs?: number;
  readonly log: HubLogger;
}

/** How long a market whose book is our engine's waits before asking for the venue's stream again. */
const ENGINE_RECHECK_MS = 30_000;
const RETRY_MS = 1_000;
const SILENT_MS = 40_000;
const VENUE_DOOR_OFF = 'trade.user_venue_off';

interface Stream {
  mode: VenuePushMode;
  last: DepthSnapshot | null;
  abort: AbortController | null;
  retry: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

export class VenueBookPush {
  readonly #options: VenueBookPushOptions;
  readonly #sink: VenuePushSink;
  readonly #streams = new Map<string, Stream>();
  #depthLimit = 50;

  constructor(options: VenueBookPushOptions, sink: VenuePushSink) {
    this.#options = options;
    this.#sink = sink;
  }

  /** How this market's book comes now, or undefined when it is not watched. */
  mode(marketId: string): VenuePushMode | undefined {
    return this.#streams.get(marketId)?.mode;
  }

  /** The newest book pushed for this market, while its stream is live. */
  last(marketId: string): DepthSnapshot | null {
    const s = this.#streams.get(marketId);
    return s?.mode === 'push' ? s.last : null;
  }

  /**
   * Watch exactly these markets at the top-N svc-ws publishes (svc-trade's stream caps it at 50): a stream opens for
   * each new one and closes for each one no longer watched.
   */
  want(markets: readonly string[], depthLimit: number): void {
    this.#depthLimit = depthLimit;
    const wanted = new Set(markets);
    for (const [marketId, s] of this.#streams) if (!wanted.has(marketId)) this.#close(marketId, s);
    for (const marketId of wanted) {
      if (this.#streams.has(marketId)) continue;
      const s: Stream = { mode: 'opening', last: null, abort: null, retry: null, closed: false };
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
  }

  #again(marketId: string, s: Stream, ms: number): void {
    if (s.closed) return;
    s.retry = setTimeout(() => {
      s.retry = null;
      void this.#open(marketId, s);
    }, ms);
    s.retry.unref?.();
  }

  #down(marketId: string, s: Stream, err: Error): void {
    if (s.closed) return;
    s.mode = 'down';
    s.last = null;
    this.#sink.down(marketId, err);
  }

  async #open(marketId: string, s: Stream): Promise<void> {
    if (s.closed) return;
    if (isEngineMarketUuid(marketId)) {
      s.mode = 'engine';
      s.last = null;
      return;
    }
    const doFetch = this.#options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const depth = Math.min(Math.max(1, this.#depthLimit), 50);
    const url = `${this.#options.tradeUrl.replace(/\/+$/, '')}/api/v1/venue/public-book/stream?symbol=${encodeURIComponent(marketId)}&depth=${depth}`;
    const abort = new AbortController();
    s.abort = abort;
    let silence: ReturnType<typeof setTimeout> | null = null;
    const heard = () => {
      if (silence) clearTimeout(silence);
      silence = setTimeout(() => abort.abort(new Error('the stream went silent')), this.#options.silentMs ?? SILENT_MS);
      silence.unref?.();
    };
    try {
      const response = await doFetch(url, { headers: { accept: 'text/event-stream' }, signal: abort.signal });
      if (!response.ok || !response.body) {
        const body: unknown = await response.json().catch(() => null);
        const code = isRecord(body) ? body.intafacedCode : undefined;
        const refusal = isRecord(body) && isRecord(body.refusal) ? body.refusal.code : undefined;
        if ((response.status === 404 && code === VENUE_DOOR_OFF) || (response.status === 422 && refusal === 'not_offered')) {
          if (s.closed) return;
          s.mode = 'engine';
          s.last = null;
          this.#again(marketId, s, ENGINE_RECHECK_MS);
          return;
        }
        throw new DepthSourceError(
          `svc-trade's book stream answered ${response.status}${typeof code === 'string' ? ` ${code}` : ''}`,
          response.status,
        );
      }
      heard();
      await readServerEvents(
        response.body,
        (event) => {
          if (s.closed) return;
          if (event.event === 'refusal') {
            this.#down(marketId, s, new DepthSourceError(`${marketId}: the venue refused its book: ${event.data}`, null));
            return;
          }
          let snapshot: DepthSnapshot;
          try {
            const body: unknown = JSON.parse(event.data);
            if (!isRecord(body)) throw new DepthSourceError(`${marketId}: a book event is not an object`, null);
            snapshot = venueDepthSnapshot(marketId, body);
          } catch (err) {
            abort.abort(err);
            return;
          }
          s.mode = 'push';
          s.last = snapshot;
          this.#sink.book(snapshot);
        },
        heard,
      );
      throw new DepthSourceError(`${marketId}: svc-trade closed the book stream`, null);
    } catch (err) {
      if (s.closed) return;
      const reason = abort.signal.aborted && abort.signal.reason instanceof Error ? abort.signal.reason : err;
      const error =
        reason instanceof DepthNoBookError || reason instanceof DepthSourceError
          ? reason
          : new DepthSourceError(
              `${marketId}: svc-trade's book stream failed: ${reason instanceof Error ? reason.message : String(reason)}`,
              null,
            );
      this.#options.log.warn({ marketId, err: error.message }, 'ws: venue book stream broke; opening it again');
      this.#down(marketId, s, error);
      this.#again(marketId, s, this.#options.retryMs ?? RETRY_MS);
    } finally {
      if (silence) clearTimeout(silence);
    }
  }
}
