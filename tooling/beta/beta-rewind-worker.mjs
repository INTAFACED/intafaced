import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  MAX_TOTAL_BYTES,
  RETENTION_MS,
  RewindStore,
  deleteActorTapes,
  pruneExpired,
  refuseLiveFilesUnderTest,
} from './beta-rewind-store.mjs';

const BATCH_MS = 4_000;
const DEFAULT_MAX_QUEUE = 256;
const DEFAULT_MAX_QUEUE_BYTES = 16 * 1024 * 1024;

function estimateBytes(payload) {
  if (!payload || typeof payload !== 'object') return 64;
  let total = 256;
  if (payload.rawBodyBuffer?.byteLength) total += payload.rawBodyBuffer.byteLength;
  if (payload.reqBodyBuffer?.byteLength) total += payload.reqBodyBuffer.byteLength;
  if (Array.isArray(payload.events)) {
    // The front has already counted the complete ingest body on the wire.
    if (Number.isSafeInteger(payload.approxBytes) && payload.approxBytes > 0) return total + payload.approxBytes;
    try {
      total += Buffer.byteLength(JSON.stringify(payload.events), 'utf8');
    } catch {
      total += payload.events.length * 256;
    }
  }
  return total;
}

/**
 * Bounded non-blocking worker client for `beta-front.mjs`.
 * Drops messages silently when the queue is full, worker crashed, or leak canary tripped.
 */
export function createRewindWorker({
  dir,
  maxQueue = DEFAULT_MAX_QUEUE,
  maxQueueBytes = DEFAULT_MAX_QUEUE_BYTES,
  onAlarm = null,
  retentionMs = RETENTION_MS,
  maxBytes = MAX_TOTAL_BYTES,
} = {}) {
  if (!dir || typeof dir !== 'string') throw new Error('createRewindWorker requires dir');
  refuseLiveFilesUnderTest(dir);

  const worker = new Worker(new URL(import.meta.url), {
    workerData: { dir, retentionMs, maxBytes },
  });

  let nextId = 1;
  let pendingCount = 0;
  let pendingBytes = 0;
  let dropped = 0;
  let dead = false;
  let closing = false;
  let tripped = false;
  const flushResolvers = new Map();
  let closePromise = null;
  let resolveClose = null;

  const settleAllFlushes = () => {
    for (const resolve of flushResolvers.values()) resolve({ ok: !dead && !tripped, tripped, dead, dropped });
    flushResolvers.clear();
  };

  worker.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'drained') {
      if (pendingCount === 0 && flushResolvers.size === 0 && !closing) worker.unref();
      return;
    }
    if (msg.kind === 'ack') {
      pendingCount = Math.max(0, pendingCount - 1);
      pendingBytes = Math.max(0, pendingBytes - (msg.bytes ?? 0));
      if (!msg.buffered && pendingCount === 0 && flushResolvers.size === 0 && !closing) worker.unref();
      return;
    }
    if (msg.kind === 'flushed') {
      const resolve = flushResolvers.get(msg.id);
      if (resolve) {
        flushResolvers.delete(msg.id);
        resolve({ ok: !tripped, tripped, dead, dropped, ...msg.stats });
      }
      if (pendingCount === 0 && flushResolvers.size === 0 && !closing) worker.unref();
      return;
    }
    if (msg.kind === 'alarm') {
      if (msg.alarm?.kind === 'leak_canary_tripped') tripped = true;
      try {
        onAlarm?.(msg.alarm);
      } catch {}
    }
  });

  worker.on('error', (err) => {
    dead = true;
    try {
      onAlarm?.({ kind: 'worker_error', message: String(err?.message ?? err) });
    } catch {}
    settleAllFlushes();
    resolveClose?.();
  });

  worker.on('exit', () => {
    dead = true;
    settleAllFlushes();
    resolveClose?.();
  });

  worker.unref();

  function enqueue(kind, payload) {
    if (dead || closing || tripped) {
      dropped += 1;
      return false;
    }
    const bytes = estimateBytes(payload);
    if (pendingCount >= maxQueue || pendingBytes + bytes > maxQueueBytes) {
      dropped += 1;
      return false;
    }
    const id = (nextId += 1);
    pendingCount += 1;
    pendingBytes += bytes;
    try {
      worker.ref();
      worker.postMessage({ kind, id, bytes, payload });
      return true;
    } catch {
      pendingCount = Math.max(0, pendingCount - 1);
      pendingBytes = Math.max(0, pendingBytes - bytes);
      dropped += 1;
      return false;
    }
  }

  return {
    appendEvents(payload) {
      return enqueue('appendEvents', payload);
    },
    storeHttpBody(payload) {
      return enqueue('storeHttpBody', payload);
    },
    prune(payload = {}) {
      return enqueue('prune', payload);
    },
    deleteActor(actor) {
      return enqueue('deleteActor', { actor });
    },
    flush() {
      if (dead || closing) return Promise.resolve({ ok: false, tripped, dead, dropped });
      const id = (nextId += 1);
      return new Promise((resolve) => {
        flushResolvers.set(id, resolve);
        try {
          worker.ref();
          worker.postMessage({ kind: 'flush', id });
        } catch {
          flushResolvers.delete(id);
          resolve({ ok: false, tripped, dead: true, dropped });
        }
      });
    },
    close() {
      if (dead) return Promise.resolve();
      if (closePromise) return closePromise;
      closing = true;
      closePromise = new Promise((resolve) => {
        resolveClose = resolve;
        try {
          worker.ref();
          worker.postMessage({ kind: 'close', id: (nextId += 1) });
        } catch {
          dead = true;
          resolve();
        }
      });
      return closePromise;
    },
    stats() {
      return { pendingCount, pendingBytes, dropped, dead, tripped };
    },
  };
}

if (!isMainThread && parentPort) {
  const { dir, retentionMs = RETENTION_MS, maxBytes = MAX_TOTAL_BYTES } = workerData;
  const store = new RewindStore({
    dir,
    retentionMs,
    maxBytes,
    batchWrites: true,
    onAlarm: (alarm) => {
      try {
        parentPort.postMessage({ kind: 'alarm', alarm });
      } catch {}
    },
  });

  let timer = null;
  let failed = false;
  function drain() {
    clearTimeout(timer);
    timer = null;
    try {
      store.flushPending();
    } catch {
      failed = true;
      parentPort.postMessage({ kind: 'alarm', alarm: { kind: 'worker_task_error', task: 'flush' } });
    }
  }

  parentPort.on('message', (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.kind === 'flush' || msg.kind === 'close' || msg.kind === 'prune' || msg.kind === 'deleteActor') drain();
    if (msg.kind === 'flush') {
      parentPort.postMessage({ kind: 'flushed', id: msg.id, stats: { ok: !failed && !store.tripped, tripped: store.tripped } });
      failed = false;
      return;
    }
    if (msg.kind === 'close') {
      parentPort.postMessage({ kind: 'closed', id: msg.id });
      parentPort.close();
      return;
    }
    try {
      if (msg.kind === 'appendEvents') {
        store.appendEvents(msg.payload);
      } else if (msg.kind === 'storeHttpBody') {
        store.storeHttpBody(msg.payload ?? {});
      } else if (msg.kind === 'prune') {
        pruneExpired(dir, { retentionMs, maxBytes, ...msg.payload });
      } else if (msg.kind === 'deleteActor') {
        if (msg.payload?.actor) deleteActorTapes(dir, msg.payload.actor);
      }
    } catch (err) {
      failed = true;
      try {
        parentPort.postMessage({
          kind: 'alarm',
          alarm: { kind: 'worker_task_error', task: msg.kind, message: String(err?.message ?? err) },
        });
      } catch {}
    } finally {
      if (store.hasPending && !timer) {
        timer = setTimeout(() => {
          drain();
          parentPort.postMessage({ kind: 'drained' });
        }, BATCH_MS);
      }
      parentPort.postMessage({ kind: 'ack', id: msg.id, bytes: msg.bytes ?? 0, buffered: store.hasPending });
    }
  });
}
