import { isRecord } from '@intafaced/contracts/guards';
import { readServerEvents } from '@intafaced/contracts/push-stream';
import type { HubLogger } from '../depth/hub.js';
import type { MarketPrice } from './price-hub.js';

export interface VenuePricesSink {
  receive(update: { readonly whole: boolean; readonly prices: readonly MarketPrice[] }, at: number): void;
  down(): void;
}

export interface VenuePricesOptions {
  readonly tradeUrl: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly retryMs?: number;
  readonly quietMs?: number;
  readonly log: HubLogger;
}

const RETRY_MS = 1_000;
const RECHECK_MS = 30_000;
// External: fastAssetCtxs on the venue's websocket reached us every 1.03 to 1.05 s, with a changed price in every message
// (measured on 22 Dec 2026, test network and main network).
const QUIET_MS = 10_000;
const DECIMAL = /^\d+(\.\d+)?$/;
const figure = (value: unknown): string | null => (typeof value === 'string' && DECIMAL.test(value) ? value : null);

function updateOf(text: string): { whole: boolean; prices: MarketPrice[]; at: number } | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(body) || !isRecord(body.value) || !Array.isArray(body.value.prices) || typeof body.asOf !== 'string') return null;
  const at = Date.parse(body.asOf);
  if (Number.isNaN(at)) return null;
  const prices = body.value.prices.flatMap((row): MarketPrice[] =>
    isRecord(row) && typeof row.symbol === 'string' ? [{ symbol: row.symbol, mark: figure(row.mark), mid: figure(row.mid) }] : [],
  );
  return { whole: body.value.whole === true, prices, at };
}

export class VenuePrices {
  readonly #options: VenuePricesOptions;
  readonly #sink: VenuePricesSink;
  #current: { abort: AbortController | null; retry: ReturnType<typeof setTimeout> | undefined; closed: boolean } | null = null;

  constructor(options: VenuePricesOptions, sink: VenuePricesSink) {
    this.#options = options;
    this.#sink = sink;
  }

  want(wanted: boolean): void {
    if (wanted === (this.#current !== null)) return;
    const was = this.#current;
    this.#current = null;
    if (was) {
      was.closed = true;
      clearTimeout(was.retry);
      was.abort?.abort();
    }
    if (!wanted) return;
    this.#current = { abort: null, retry: undefined, closed: false };
    void this.#open(this.#current);
  }

  async #open(stream: NonNullable<VenuePrices['#current']>): Promise<void> {
    const doFetch = this.#options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    const abort = new AbortController();
    stream.abort = abort;
    let wait = this.#options.retryMs ?? RETRY_MS;
    let quiet: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(quiet);
      quiet = setTimeout(() => abort.abort(new Error('no price came')), this.#options.quietMs ?? QUIET_MS);
      quiet.unref?.();
    };
    try {
      heard();
      const url = `${this.#options.tradeUrl.replace(/\/+$/, '')}/api/v1/venue/public-prices/stream`;
      const response = await doFetch(url, { headers: { accept: 'text/event-stream' }, signal: abort.signal });
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        if ([404, 422, 501].includes(response.status)) wait = RECHECK_MS;
        throw new Error(`svc-trade's price stream answered ${response.status}`);
      }
      await readServerEvents(response.body, (event) => {
        if (stream.closed) return;
        if (event.event === 'refusal') return this.#sink.down();
        const update = updateOf(event.data);
        if (!update) return abort.abort(new Error('a price event could not be read'));
        heard();
        this.#sink.receive(update, update.at);
      });
      throw new Error('svc-trade closed the price stream');
    } catch (err) {
      if (stream.closed) return;
      const reason = abort.signal.aborted && abort.signal.reason instanceof Error ? abort.signal.reason : err;
      this.#options.log.warn(
        { err: reason instanceof Error ? reason.message : String(reason) },
        'ws: the price stream broke; desks read their prices until it opens again',
      );
      this.#sink.down();
      stream.retry = setTimeout(() => void this.#open(stream), wait);
      stream.retry.unref?.();
    } finally {
      clearTimeout(quiet);
    }
  }
}
