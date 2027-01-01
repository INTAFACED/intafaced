/**
 * A line that lets nothing through, and a browser that doesn't say offline. Chrome then asks for a connection again after ever longer waits, and every
 * read joins an attempt that is already waiting: ending the read doesn't end the attempt. After a cut of a minute and a half the next try could be a
 * minute away. It begins a fresh attempt only for more calls than it has attempts, and has six at most. So once nothing at all answers, no read is left
 * out there, and one small question after the other goes instead. Each is left out for long, so it brings an attempt of its own.
 *
 * A read that comes back by itself (`standsAside`) ends as unanswered at once. Every other one waits here for as long as its caller gives it, as it would
 * have waited out there, and goes with the first answer (`overLine`). What writes is never held, ended or sent again: an order and a payment go as ever.
 */
const TICK_MS = 1_000;
/** Nothing answered for this long although something was asked: one small file is asked for, which a slow service doesn't hold up. */
const QUIET_MS = 8_000;
/** And when that doesn't come either within this long, it is the line. */
const DOUBT_MS = 4_000;
/** With five of them this far apart their tries fall close together, and the line's return is seen within seconds, at worst within half a minute. */
const KNOCK_EVERY_MS = 15_000;
const KNOCKS_MOST = 5;
/** A service that comes back never answers what it was asked before it went, so the oldest makes room for a new one. */
const KNOCK_LASTS_MS = KNOCKS_MOST * KNOCK_EVERY_MS;
/** A question that the browser gave up by itself: the next one goes soon. */
const KNOCK_AGAIN_MS = 2_000;
const SMALL_FILE = '/manifest.webmanifest';

interface Reader {
  readonly from: number;
  readonly end: () => void;
}

const asides = new WeakSet<AbortSignal>();
export const standsAside = (signal: AbortSignal): void => void asides.add(signal);
export const isAside = (signal: AbortSignal | undefined): signal is AbortSignal => signal !== undefined && asides.has(signal);

const readers = new Set<Reader>();
const held = new Set<AbortController>();
const waiting = new Set<() => void>();
const backs = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let heardAt = -Infinity;
let doubtedAt: number | null = null;
let silent = false;
let knocks = 0;
let knockAt = 0;

/** Something answered, whatever it said. */
export function lineAnswered(): void {
  heardAt = performance.now();
  doubtedAt = null;
  if (!silent) return;
  silent = false;
  globalThis.removeEventListener?.('online', lineAnswered);
  const all = [...waiting];
  waiting.clear();
  for (const go of all) go();
  for (const hear of [...backs]) hear();
}

function knock() {
  knocks += 1;
  knockAt = performance.now() + KNOCK_EVERY_MS;
  const own = new AbortController();
  const ends = setTimeout(() => own.abort(), KNOCK_LASTS_MS);
  void fetch(SMALL_FILE, { method: 'HEAD', cache: 'no-store', credentials: 'same-origin', signal: own.signal })
    .then(lineAnswered, () => {
      knockAt = Math.min(knockAt, performance.now() + KNOCK_AGAIN_MS);
    })
    .finally(() => {
      clearTimeout(ends);
      knocks -= 1;
    });
}

function look() {
  timer = undefined;
  if (readers.size === 0 && !silent) return;
  timer = setTimeout(look, TICK_MS);
  // out of sight nobody waits for it
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    doubtedAt = null;
    return;
  }
  const now = performance.now();
  if (silent) {
    if (now >= knockAt && knocks < KNOCKS_MOST) knock();
    return;
  }
  let oldest = now;
  for (const { from } of readers) oldest = Math.min(oldest, from);
  if (now - Math.max(heardAt, oldest) < QUIET_MS) {
    doubtedAt = null;
  } else if (doubtedAt === null) {
    doubtedAt = now;
    if (knocks < KNOCKS_MOST) knock();
  } else if (now - doubtedAt >= DOUBT_MS) {
    silent = true;
    globalThis.addEventListener?.('online', lineAnswered);
    for (const { end } of [...readers]) end();
    for (const one of [...held]) one.abort();
  }
}

/** One read that stands aside. `end` is called once the line is silent. Whoever reads calls `left` when it is over. */
export function joinLine(end: () => void): { readonly left: () => void } {
  const reader: Reader = { from: performance.now(), end };
  readers.add(reader);
  timer ??= setTimeout(look, TICK_MS);
  return { left: () => void readers.delete(reader) };
}

export const isLineSilent = (): boolean => silent;
/** Hears that the line answers again after a silence: what was refused meanwhile is asked for now. */
export function onLineBack(hear: () => void): () => void {
  backs.add(hear);
  return () => void backs.delete(hear);
}

function untilAnswered(signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const stopped = () => {
      waiting.delete(go);
      reject(signal?.reason instanceof Error ? signal.reason : new Error('stopped'));
    };
    const go = () => {
      signal?.removeEventListener('abort', stopped);
      resolve();
    };
    if (signal?.aborted) return stopped();
    waiting.add(go);
    signal?.addEventListener('abort', stopped, { once: true });
  });
}

/** The same calls over this line. A read that is out when the line falls silent, or is asked then, goes again once it answers, unless its caller ended it. */
export function overLine(send: typeof fetch): typeof fetch {
  const asked: typeof fetch = (input, init) => {
    const answer = send(input, init);
    void answer.then(lineAnswered, () => undefined);
    return answer;
  };
  const read = async (input: Parameters<typeof fetch>[0], init: RequestInit): Promise<Response> => {
    for (;;) {
      if (silent) await untilAnswered(init.signal);
      const own = new AbortController();
      const stop = () => own.abort(init.signal?.reason);
      if (init.signal?.aborted) stop();
      else init.signal?.addEventListener('abort', stop, { once: true });
      held.add(own);
      try {
        return await asked(input, { ...init, signal: own.signal });
      } catch (error) {
        if (!silent || init.signal?.aborted || !own.signal.aborted) throw error;
      } finally {
        held.delete(own);
      }
    }
  };
  return (input, init) => (init?.method === undefined || init.method === 'GET' ? read(input, init ?? {}) : asked(input, init));
}
