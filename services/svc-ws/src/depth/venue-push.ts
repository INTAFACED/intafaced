import { isRecord } from '@intafaced/contracts/guards';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import type { DepthSnapshot } from '@intafaced/market-data';
import { isEngineMarketUuid, venueDepthSnapshot } from '../venue-source.js';
import type { HubLogger } from './hub.js';
import { DepthNoBookError, DepthSourceError } from './source.js';

export type VenuePushMode = 'opening' | 'push' | 'engine' | 'down';

export interface VenuePushSink {
  book(snapshot: DepthSnapshot): void;
  down(marketId: string, err: Error): void;
}

export interface VenueBookPushOptions {
  readonly tradeUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly retryMs?: number;
  readonly silentMs?: number;
  readonly log: HubLogger;
}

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

  mode(marketId: string): VenuePushMode | undefined {
    return this.#streams.get(marketId)?.mode;
  }

  last(marketId: string): DepthSnapshot | null {
    const s = this.#streams.get(marketId);
    return s?.mode === 'push' ? s.last : null;
  }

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
          if (marketId === 'BTC-PERP') process.stderr.write('BENCH_BOOK ws ' + Date.now() + ' ' + String(snapshot.bids[0]?.[0]) + '\n');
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
