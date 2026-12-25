import type { ReplayAsk, Replayed } from './account-replay';

export interface ReplayWorkerRequest {
  readonly id: number;
  readonly ask: ReplayAsk;
}

export type ReplayWorkerResponse = { readonly id: number; readonly result: Replayed } | { readonly id: number; readonly error: string };

interface PendingReplay {
  readonly resolve: (value: Replayed) => void;
  readonly reject: (reason: unknown) => void;
  readonly cleanup: () => void;
}

let sharedWorker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, PendingReplay>();

function dropWorker(worker: Worker, reason: Error): void {
  if (sharedWorker !== worker) return;
  sharedWorker = null;
  worker.onmessage = null;
  worker.onerror = null;
  worker.onmessageerror = null;
  try {
    worker.terminate();
  } catch {
    // ignore terminate failures on an already-broken worker
  }
  const waiters = [...pending.values()];
  pending.clear();
  for (const waiter of waiters) {
    waiter.cleanup();
    waiter.reject(reason);
  }
}

function getWorker(): Worker {
  if (sharedWorker) return sharedWorker;
  const worker = new Worker(new URL('./account-replay.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (event: MessageEvent<ReplayWorkerResponse>) => {
    const data = event.data;
    if (!data || typeof data.id !== 'number') return;
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    waiter.cleanup();
    if ('error' in data) waiter.reject(new Error(data.error || 'the replay did not run'));
    else waiter.resolve(data.result);
  };
  worker.onerror = (event) => {
    dropWorker(worker, new Error(event.message || 'the replay did not run'));
  };
  worker.onmessageerror = () => {
    dropWorker(worker, new Error('the replay did not run'));
  };
  sharedWorker = worker;
  return worker;
}

/** Terminates the shared replay worker and rejects any in-flight requests. */
export function resetReplayWorker(): void {
  if (sharedWorker) dropWorker(sharedWorker, new Error('the replay worker was reset'));
}

/** Counts away from the page, so that typing, scrolling and sending never wait for it. */
export function replayInWorker(ask: ReplayAsk, signal: AbortSignal): Promise<Replayed> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const id = ++nextId;
    let worker: Worker;
    try {
      worker = getWorker();
    } catch (error) {
      return reject(error);
    }
    const stop = () => {
      if (!pending.delete(id)) return;
      reject(signal.reason);
    };
    const cleanup = () => {
      signal.removeEventListener('abort', stop);
    };
    signal.addEventListener('abort', stop, { once: true });
    pending.set(id, { resolve, reject, cleanup });
    try {
      const request: ReplayWorkerRequest = { id, ask };
      worker.postMessage(request);
    } catch (error) {
      if (pending.delete(id)) {
        cleanup();
        reject(error);
      }
    }
  });
}
