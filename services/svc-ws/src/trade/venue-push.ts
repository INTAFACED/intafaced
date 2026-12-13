import { isRecord } from '@intafaced/contracts/guards';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import type { HubLogger } from '../depth/hub.js';
import { isEngineMarketUuid } from '../venue-source.js';
import type { StoredPrint, VenueTradesStatus } from './hub.js';

export interface VenueTradesSink {
  prints(marketId: string, prints: readonly StoredPrint[]): void;
  status(marketId: string, code: VenueTradesStatus): void;
}

export interface VenueTradesPushOptions {
  readonly tradeUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly retryMs?: number;
  readonly silentMs?: number;
  readonly log: HubLogger;
}

const RECHECK_MS = 30_000;
const RETRY_MS = 1_000;
const SILENT_MS = 40_000;
const SEEN_KEPT = 200;
const VENUE_DOOR_OFF = 'trade.user_venue_off';
const DECIMAL = /^\d+(\.\d+)?$/;

interface Stream {
  abort: AbortController | null;
  retry: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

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
  readonly #seen = new Map<string, { ids: string[]; known: Set<string>; sequence: number }>();

  constructor(options: VenueTradesPushOptions, sink: VenueTradesSink) {
    this.#options = options;
    this.#sink = sink;
  }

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
