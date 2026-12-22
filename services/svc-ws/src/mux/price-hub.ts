import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_POLICY, CLOSE_TRY_LATER, type DepthSink } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';

export const PRICES_UNAVAILABLE = 'prices.unavailable' as const;

export interface MarketPrice {
  readonly symbol: string;
  readonly mark: string | null;
  readonly mid: string | null;
}

export interface PriceHubOptions {
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly onWatched: (watched: boolean) => void;
}

interface Subscription {
  readonly sink: DepthSink;
  missed: number;
}

const STATUS_FRAME = JSON.stringify({ type: 'status', code: PRICES_UNAVAILABLE });
const frameOf = (type: 'snapshot' | 'update', at: number, prices: Iterable<MarketPrice>) =>
  JSON.stringify({ type, at, prices: Object.fromEntries([...prices].map(({ symbol, mark, mid }) => [symbol, [mark, mid]])) });

export class PriceHub {
  readonly #options: PriceHubOptions;
  readonly #subscriptions = new Set<Subscription>();
  readonly #latest = new Map<string, MarketPrice>();
  #state: 'opening' | 'live' | 'down' = 'opening';
  #at = 0;

  constructor(options: PriceHubOptions) {
    this.#options = options;
  }

  get connections(): number {
    return this.#subscriptions.size;
  }

  attach(sink: DepthSink): (() => void) | null {
    const { highWaterBytes, maxLagTicks, maxConnections } = this.#options;
    const refuse = (code: number, reason: string) => {
      sink.close(code, resolveWsCopy(reason));
      return null;
    };
    if (!isPublishedHighWaterBytes(highWaterBytes)) return refuse(CLOSE_POLICY, WS_COPY.highWaterBytesUnset);
    if (!isPublishedMaxLagTicks(maxLagTicks)) return refuse(CLOSE_POLICY, WS_COPY.maxLagTicksUnset);
    if (!isPublishedConnectionCeiling(maxConnections)) return refuse(CLOSE_POLICY, WS_COPY.muxMaxSeatsUnset);
    if (this.#subscriptions.size >= maxConnections) return refuse(CLOSE_TRY_LATER, WS_COPY.atCapacity);
    const sub: Subscription = { sink, missed: 0 };
    this.#subscriptions.add(sub);
    if (this.#subscriptions.size === 1) this.#options.onWatched(true);
    this.#sendState(sub);
    return () => this.#leave(sub);
  }

  resync(sink: DepthSink): 'sent' | 'pending' | 'not_subscribed' {
    const sub = [...this.#subscriptions].find((one) => one.sink === sink);
    if (!sub) return 'not_subscribed';
    return this.#sendState(sub) ? 'sent' : 'pending';
  }

  receive(update: { readonly whole: boolean; readonly prices: readonly MarketPrice[] }, at: number): void {
    if (this.#subscriptions.size === 0) return;
    if (update.whole) this.#latest.clear();
    for (const price of update.prices) this.#latest.set(price.symbol, price);
    const whole = update.whole || this.#state !== 'live';
    this.#state = 'live';
    this.#at = at;
    const frame = whole ? frameOf('snapshot', at, this.#latest.values()) : frameOf('update', at, update.prices);
    const { highWaterBytes, maxLagTicks } = this.#options;
    for (const sub of [...this.#subscriptions]) {
      if (sub.sink.bufferedBytes > (highWaterBytes ?? 0)) {
        sub.missed += 1;
        if (sub.missed < (maxLagTicks ?? 1)) continue;
        this.#leave(sub);
        sub.sink.close(CLOSE_TRY_LATER, `slow consumer: outbound buffer over ${highWaterBytes} bytes for ${sub.missed} ticks`);
      } else if (sub.missed > 0) {
        sub.missed = 0;
        this.#sendState(sub);
      } else this.#write(sub, frame);
    }
  }

  down(): void {
    if (this.#state === 'down') return;
    this.#state = 'down';
    this.#latest.clear();
    for (const sub of [...this.#subscriptions]) this.#write(sub, STATUS_FRAME);
  }

  closeAll(code: number, reason: string): void {
    for (const sub of [...this.#subscriptions]) {
      this.#leave(sub);
      sub.sink.close(code, reason);
    }
  }

  #sendState(sub: Subscription): boolean {
    if (this.#state === 'opening') return false;
    this.#write(sub, this.#state === 'down' ? STATUS_FRAME : frameOf('snapshot', this.#at, this.#latest.values()));
    return true;
  }

  #write(sub: Subscription, frame: string): void {
    try {
      sub.sink.send(frame);
    } catch {
      this.#leave(sub);
      sub.sink.close(1001, 'send failed');
    }
  }

  #leave(sub: Subscription): void {
    if (!this.#subscriptions.delete(sub) || this.#subscriptions.size > 0) return;
    this.#latest.clear();
    this.#state = 'opening';
    this.#options.onWatched(false);
  }
}
