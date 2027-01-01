/**
 * A line that lets nothing through, and a browser that doesn't say offline. Chrome then asks for a connection again after ever longer waits, and every
 * read joins an attempt that is already waiting: ending the read doesn't end the attempt. After a cut of a minute and a half the next try could be a
 * minute away. It begins a fresh attempt only for more calls than it has attempts. So once nothing at all answers, the reads that come back by themselves
 * end as unanswered without going out, and one small question after the other goes instead. Each is left out for long, so it brings an attempt of its own.
 *
 * Only reads that said so (`standsAside`) are ended. An order, a payment and what is read for them go as ever, and a connection is left for them.
 */
const TICK_MS = 1_000;
/** Nothing answered for this long although something was asked: one small file is asked for, which a slow service doesn't hold up. */
const QUIET_MS = 8_000;
/** And when that doesn't come either within this long, it is the line. */
const DOUBT_MS = 4_000;
/** With five of them this far apart, one try falls within 15 s of the line's return, however long it was gone. */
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
