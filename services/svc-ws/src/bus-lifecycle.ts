import type { HubLogger } from './depth/hub.js';

export interface BusLifecycleConnectResult {
  readonly close: () => Promise<void>;
  readonly tradesUp: boolean;
  readonly privateUp: boolean;
  readonly retryPrivate?: () => Promise<boolean>;
  readonly sessionLost?: Promise<void>;
}

export interface BusLifecycleOptions {
  readonly attempt: () => Promise<BusLifecycleConnectResult>;
  readonly log: HubLogger;
  readonly initialBackoffMs?: number;
  readonly maxBackoffMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface BusLifecycle {
  start(): void;
  stop(): Promise<void>;
  readonly tradesBus: () => boolean;
  readonly privateBus: () => boolean;
}

const DEFAULT_INITIAL_MS = 1_000;
const DEFAULT_MAX_MS = 60_000;

export function createBusLifecycle(options: BusLifecycleOptions): BusLifecycle {
  const {
    attempt,
    log,
    initialBackoffMs = DEFAULT_INITIAL_MS,
    maxBackoffMs = DEFAULT_MAX_MS,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = options;

  let stopped = false;
  let loop: Promise<void> | null = null;
  let handle: BusLifecycleConnectResult | null = null;
  let tradesUp = false;
  let privateUp = false;

  function apply(result: BusLifecycleConnectResult | null): void {
    handle = result;
    tradesUp = result?.tradesUp === true;
    privateUp = result?.privateUp === true;
  }

  function patch(partial: Partial<Pick<BusLifecycleConnectResult, 'tradesUp' | 'privateUp'>>): void {
    const base = handle;
    if (!base) return;
    apply({
      close: base.close,
      tradesUp: partial.tradesUp ?? base.tradesUp,
      privateUp: partial.privateUp ?? base.privateUp,
      retryPrivate: base.retryPrivate,
      sessionLost: base.sessionLost,
    });
  }

  interface HalfRetryWatch {
    readonly gone: () => boolean;
    readonly gonePromise: Promise<void> | null;
  }

  function watchSession(result: BusLifecycleConnectResult): HalfRetryWatch {
    if (!result.sessionLost) return { gone: () => false, gonePromise: null };
    let gone = false;
    let resolveGone: () => void = () => undefined;
    const gonePromise = new Promise<void>((resolve) => {
      resolveGone = resolve;
    });
    void result.sessionLost.then(() => {
      gone = true;
      resolveGone();
    });
    return { gone: () => gone, gonePromise };
  }

  function pauseForRetry(ms: number, watch: HalfRetryWatch): Promise<void> {
    if (!watch.gonePromise) return sleep(ms);
    return Promise.race([sleep(ms), watch.gonePromise]);
  }

  async function retryPrivateHalf(result: BusLifecycleConnectResult, startBackoff: number, watch: HalfRetryWatch): Promise<void> {
    let backoff = startBackoff;
    while (!stopped && !watch.gone()) {
      await pauseForRetry(backoff, watch);
      if (stopped || watch.gone()) return;
      try {
        const up = await result.retryPrivate!();
        if (stopped || watch.gone()) return;
        if (up) {
          patch({ tradesUp: true, privateUp: true });
          log.info({ tradesBus: true, privateBus: true }, 'svc-ws: private bus consumers attached after retry');
          return;
        }
      } catch (err) {
        if (stopped || watch.gone()) return;
        log.warn(
          { err: String(err), backoffMs: backoff },
          'svc-ws: private bus still unavailable — trade tape still attached; retrying private half',
        );
      }
      backoff = Math.min(backoff * 2, maxBackoffMs);
    }
  }

  function halvesSettled(result: BusLifecycleConnectResult): boolean {
    const privateOk = result.privateUp || result.retryPrivate === undefined;
    return result.tradesUp && privateOk;
  }

  function needsHalfRetry(result: BusLifecycleConnectResult): boolean {
    return result.tradesUp && result.retryPrivate !== undefined && !result.privateUp;
  }

  async function afterAttach(result: BusLifecycleConnectResult, backoffReset: { value: number }): Promise<'lost' | 'done'> {
    if (!result.sessionLost) return 'done';
    await result.sessionLost;
    if (stopped) return 'done';
    log.warn({ tradesBus: false, privateBus: false }, 'svc-ws: bus session lost — depth still serves; re-attaching');
    await result.close().catch(() => undefined);
    apply(null);
    backoffReset.value = initialBackoffMs;
    return 'lost';
  }

  async function run(): Promise<void> {
    const backoff = { value: initialBackoffMs };
    while (!stopped) {
      try {
        const result = await attempt();
        if (stopped) {
          await result.close().catch(() => undefined);
          apply(null);
          return;
        }
        apply(result);
        if (halvesSettled(result)) {
          log.info({ tradesBus: true, privateBus: result.privateUp }, 'svc-ws: bus consumers attached');
          if ((await afterAttach(result, backoff)) === 'lost' && !stopped) continue;
          return;
        }
        if (needsHalfRetry(result)) {
          log.info(
            {
              tradesBus: true,
              privateBus: result.privateUp,
            },
            'svc-ws: bus consumers attached (private still retrying)',
          );
          const watch = watchSession(result);
          const retries = retryPrivateHalf(result, backoff.value, watch);
          if (watch.gonePromise) {
            const outcome = await Promise.race([retries.then(() => 'halves' as const), watch.gonePromise.then(() => 'lost' as const)]);
            if (outcome === 'lost') {
              void retries.catch(() => undefined);
              if ((await afterAttach(result, backoff)) === 'lost' && !stopped) continue;
              return;
            }
          }
          await retries;
          if (stopped) return;
          const live = handle ?? result;
          if ((await afterAttach(live, backoff)) === 'lost' && !stopped) continue;
          return;
        }
        if (result.tradesUp || result.privateUp) {
          log.info({ tradesBus: result.tradesUp, privateBus: result.privateUp }, 'svc-ws: bus consumers attached');
          if ((await afterAttach(result, backoff)) === 'lost' && !stopped) continue;
          return;
        }
        await result.close().catch(() => undefined);
        apply(null);
      } catch (err) {
        apply(null);
        if (stopped) return;
        log.warn(
          { err: String(err), backoffMs: backoff.value },
          'svc-ws: trade/private bus unavailable — depth still serves; retrying with backoff',
        );
      }
      if (stopped) return;
      await sleep(backoff.value);
      backoff.value = Math.min(backoff.value * 2, maxBackoffMs);
    }
  }

  return {
    start() {
      if (loop) return;
      stopped = false;
      loop = run();
    },
    async stop() {
      stopped = true;
      if (handle) {
        await handle.close().catch(() => undefined);
        apply(null);
      }
      if (loop) {
        await loop.catch(() => undefined);
        loop = null;
      }
    },
    tradesBus: () => tradesUp,
    privateBus: () => privateUp,
  };
}
