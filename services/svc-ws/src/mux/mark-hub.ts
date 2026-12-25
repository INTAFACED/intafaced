import { resolveWsCopy, WS_COPY } from '../copy.js';
import { CLOSE_POLICY, CLOSE_TRY_LATER, type DepthSink } from '../depth/hub.js';
import { isPublishedHighWaterBytes } from '../high-water-bytes.js';
import { isPublishedConnectionCeiling } from '../max-connections.js';
import { isPublishedMaxLagTicks } from '../max-lag-ticks.js';

const MARKS_UNAVAILABLE = 'marks.unavailable' as const;

export interface MarksUpdate {
  readonly whole: boolean;
  readonly marks: ReadonlyMap<string, string>;
}

export interface MarkHubOptions {
  readonly highWaterBytes: number | undefined;
  readonly maxLagTicks: number | undefined;
  readonly maxConnections: number | undefined;
  readonly onWatched: (watched: boolean) => void;
}

interface Subscription {
  readonly sink: DepthSink;
  missed: number;
}

const STATUS_FRAME = JSON.stringify({ type: 'status', code: MARKS_UNAVAILABLE });
const frameOf = (type: 'snapshot' | 'update', at: number, marks: ReadonlyMap<string, string>) =>
  JSON.stringify({ type, at, marks: Object.fromEntries(marks) });

export class MarkHub {
  readonly #options: MarkHubOptions;
  readonly #subscriptions = new Set<Subscription>();
  readonly #latest = new Map<string, string>();
  #state: 'opening' | 'live' | 'down' = 'opening';
  #at = 0;
  #snapshotFrame: string | null = null;

  constructor(options: MarkHubOptions) {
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
    let sub: Subscription | undefined;
    for (const one of this.#subscriptions) {
      if (one.sink === sink) {
        sub = one;
        break;
      }
    }
    if (!sub) return 'not_subscribed';
    return this.#sendState(sub) ? 'sent' : 'pending';
  }

  receive(update: MarksUpdate, at: number): void {
    if (this.#subscriptions.size === 0) return;
    const prevState = this.#state;
    const prevAt = this.#at;
    const whole = update.whole || this.#state !== 'live';
    let changed: Map<string, string> | null = null;
    if (update.whole) {
      this.#latest.clear();
      for (const [symbol, mark] of update.marks) this.#latest.set(symbol, mark);
    } else if (!whole) {
      for (const [symbol, mark] of update.marks) {
        if (this.#latest.get(symbol) === mark) continue;
        this.#latest.set(symbol, mark);
        changed ??= new Map();
        changed.set(symbol, mark);
      }
    } else {
      for (const [symbol, mark] of update.marks) this.#latest.set(symbol, mark);
    }
    this.#state = 'live';
    this.#at = at;
    if (whole || changed !== null || prevState !== 'live' || prevAt !== at) {
      this.#snapshotFrame = null;
    }
    if (!whole && changed === null) {
      let anyMissed = false;
      for (const sub of this.#subscriptions) {
        if (sub.missed > 0) {
          anyMissed = true;
          break;
        }
      }
      if (!anyMissed) return;
    }
    const frame = whole ? this.#getSnapshotFrame() : changed !== null ? frameOf('update', at, changed) : null;
    const { highWaterBytes, maxLagTicks } = this.#options;
    for (const sub of this.#subscriptions) {
      if (sub.sink.bufferedBytes > (highWaterBytes ?? 0)) {
        if (frame !== null) {
          sub.missed += 1;
          if (sub.missed >= (maxLagTicks ?? 1)) {
            this.#leave(sub);
            sub.sink.close(CLOSE_TRY_LATER, `slow consumer: outbound buffer over ${highWaterBytes} bytes for ${sub.missed} ticks`);
          }
        }
      } else if (sub.missed > 0) {
        sub.missed = 0;
        this.#sendState(sub);
      } else if (frame !== null) {
        this.#write(sub, frame);
      }
    }
  }

  down(): void {
    if (this.#state === 'down') return;
    this.#state = 'down';
    this.#latest.clear();
    this.#snapshotFrame = null;
    for (const sub of this.#subscriptions) this.#write(sub, STATUS_FRAME);
  }

  closeAll(code: number, reason: string): void {
    for (const sub of this.#subscriptions) {
      this.#leave(sub);
      sub.sink.close(code, reason);
    }
  }

  #getSnapshotFrame(): string {
    return (this.#snapshotFrame ??= frameOf('snapshot', this.#at, this.#latest));
  }

  #sendState(sub: Subscription): boolean {
    if (this.#state === 'opening') return false;
    this.#write(sub, this.#state === 'down' ? STATUS_FRAME : this.#getSnapshotFrame());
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
    this.#snapshotFrame = null;
    this.#state = 'opening';
    this.#options.onWatched(false);
  }
}
