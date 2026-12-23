import type { ReplayAsk, Replayed } from './account-replay';

/** Counts away from the page, so that typing, scrolling and sending never wait for it. */
export function replayInWorker(ask: ReplayAsk, signal: AbortSignal): Promise<Replayed> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const worker = new Worker(new URL('./account-replay.worker.ts', import.meta.url), { type: 'module' });
    const stop = () => {
      worker.terminate();
      reject(signal.reason);
    };
    const over = () => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
    };
    signal.addEventListener('abort', stop, { once: true });
    worker.onmessage = (event: MessageEvent<Replayed>) => {
      over();
      resolve(event.data);
    };
    worker.onerror = (event) => {
      over();
      reject(new Error(event.message || 'the replay did not run'));
    };
    worker.postMessage(ask);
  });
}
