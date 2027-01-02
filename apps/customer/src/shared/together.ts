import { isRecord } from '@intafaced/contracts/guards';

/**
 * Initial reads share a request without adding a timer. A fast read waits only for siblings in its batch,
 * up to the server's one-second cutoff. Periodic polls opt into a shared window with `mayWait`.
 * Everything that writes, streams, downloads files, or runs unauthenticated goes alone.
 */
const BEAT_MS = 2_000;
/** Timers for the same beat fire within this. */
const COMPANY_MS = 30;
const MOST = 24;
/** The front door takes an address of 8,000 characters. */
const LONGEST = 6_000;
/** A service without this door, because it is older than the page, isn't asked for it again for this long. */
const APART_MS = 60_000;
const CACHE_MAX = 128;
const MAX_STAMP_CHARS = 62;
const DOOR = '/api/v1/together';
/** Match the paths accepted by services/svc-trade/src/together.ts. */
const PART = /^\/api\/(v1\/venue|trade\/trpc)(\/[A-Za-z0-9][A-Za-z0-9._-]*)+(\?[^#\s]*)?$/;
const NOT_A_READ = /\/(stream|file)(\?|$)/;
const CSV = /[?&]format=csv(?:&|$)/i;
/** Keep history and the checks awaited after readFacts calls early out of the initial ticket batch. */
const HEAVY_PATH =
  /^\/api\/(?:v1\/venue\/(?:fills|funding-payments|funding-history|account-history|candles|chart-candles|book|public-book|public-trades|trades|orders\/history|orders\/over-time|arrivals|departures|own-moves|convert\/history|protection-agent|spot-agent|builder-fee-approval|referral|fee-tier)|trade\/trpc\/(?:facts\.(?:dayLines|marketDays|pastPrices|openInterest)|dailyLoss\.get|coolDown\.get|entryExits\.list|journal\.[^?]+))(?:$|\?)/;
/** Every market with its rules and prices is about a megabyte. What somebody has is a few lines, and stands before all of that is read. */
const MARKET_PATH = /^\/api\/v1\/venue\/(?:markets|tickers|market-states)(?:$|\?)/;
/** What came in, went out and is lent or owed counts in every total, and takes as long as the exchange needs for its list: neither history nor the account waits for it. */
const PASSAGE_PATH = /^\/api\/v1\/venue\/(?:deposits|withdrawals|lending)(?:$|\?)/;

/** The lists that are long and that nobody presses a button for: every trade and payment of an account, and a year of prices. */
const LONG_PATH =
  /^\/api\/(?:v1\/venue\/(?:fills|funding-payments|account-history|orders\/history|orders\/over-time|arrivals|departures|own-moves)|trade\/trpc\/(?:facts\.(?:dayLines|marketDays|pastPrices)|journal\.[^?]+))(?:$|\?)/;
/** What the long lists wait for before they leave. Null: nothing. */
let longWaits: Promise<void> | null = null;
/**
 * While a page opens, the long lists wait until this is over. Asked for in the same moment as the few lines that somebody's total is made of, they kept the
 * service, the line and the page busy, and those lines waited behind them. Nothing else waits, and the lists then go in one question.
 */
export function holdsLong(until: Promise<void>): void {
  const mine = until.then(() => {
    if (longWaits === mine) longWaits = null;
  });
  longWaits = mine;
}
/** Whether a page is opening this moment, and its long lists wait. */
export const isOpening = (): boolean => longWaits !== null;

const isEligible = (url: string): boolean => PART.test(url) && !NOT_A_READ.test(url) && !CSV.test(url);

const patience = new WeakMap<AbortSignal, number>();
const parsedBodies = new WeakMap<Response, unknown>();

/** Returns the already-parsed JSON body attached to a gathered Response so api.ts skips JSON.stringify + JSON.parse. */
export function readParsedBody(response: Response): { readonly ok: true; readonly body: unknown } | { readonly ok: false } {
  return parsedBodies.has(response) ? { ok: true, body: parsedBodies.get(response) } : { ok: false };
}

/** This signal's next reads come back by themselves, so they may wait this long for others to go with. */
export const mayWait = (signal: AbortSignal, ms = COMPANY_MS): void => void patience.set(signal, ms);
export const canWaitForPolls = (signal: AbortSignal | undefined): boolean => signal !== undefined && (patience.get(signal) ?? 0) > 0;
/** The same signal, and it waits for others as long as that one would. */
export function waitsLike(signal: AbortSignal, other: AbortSignal | undefined): AbortSignal {
  const wait = other && patience.get(other);
  if (wait !== undefined) patience.set(signal, wait);
  return signal;
}
/** A signal of that kind for reads that nobody ends early. */
export function inCompany(ms = COMPANY_MS): AbortSignal {
  const { signal } = new AbortController();
  mayWait(signal, ms);
  return signal;
}

/** A shared read can join the initiating poll's batch, but none of its readers can cancel the others. */
export function sharedPollSignal(initiator?: AbortSignal): AbortSignal | undefined {
  const wait = initiator && patience.get(initiator);
  return wait === undefined ? undefined : inCompany(wait);
}

/** How long until the last beat before `waitMs` from now, so that whatever comes back every two seconds comes back together. */
export function untilBeat(waitMs: number, now = performance.now()): number {
  if (waitMs < BEAT_MS) return waitMs;
  const left = Math.floor((now + waitMs) / BEAT_MS) * BEAT_MS - now;
  return left < waitMs / 2 ? left + BEAT_MS : left;
}

type Settled = { readonly status: number; readonly body: unknown; readonly id: string | null } | { readonly response: Response };
type CacheEntry = { readonly etag: string; readonly body: unknown; readonly barPrefix?: string };
const isChart = (url: string) => /^\/api\/v1\/venue\/candles(?:\?|$)/.test(url) && !/[?&](?:before|since)=/.test(url);
type Lane = 'company' | 'burst:fast' | 'burst:market' | 'burst:passage' | 'burst:heavy' | 'burst:long';
const burstOf = (url: string): Lane =>
  HEAVY_PATH.test(url) ? 'burst:heavy' : MARKET_PATH.test(url) ? 'burst:market' : PASSAGE_PATH.test(url) ? 'burst:passage' : 'burst:fast';

interface Waiter {
  readonly signal: AbortSignal | undefined;
  readonly resolve: (answer: Response | null) => void;
  readonly reject: (error: Error) => void;
  cleanup: (() => void) | undefined;
}

interface QueuedPart {
  readonly url: string;
  readonly waiters: Set<Waiter>;
}

interface Group {
  readonly key: string;
  readonly token: string;
  readonly parts: Map<string, QueuedPart>;
  leavesAt: number;
  timer: ReturnType<typeof setTimeout> | undefined;
}

// Inside an ask value, ? and = belong to the inner URL. Only & starts the next parameter.
// Keep escaping ampersands, plus signs, fragments and existing percent escapes.
const parameter = (value: string): string =>
  encodeURIComponent(value).replaceAll('%2F', '/').replaceAll('%3A', ':').replaceAll('%3F', '?').replaceAll('%3D', '=');
type BatchedPart = { readonly part: QueuedPart; readonly route: string; readonly validator: string | undefined };

interface TogetherAnswer {
  readonly status: number;
  readonly hasBody: boolean;
  readonly body: unknown;
  readonly etag: string | undefined;
  readonly asOf: string | undefined;
  readonly reportedAt: string | undefined;
}

function parseTogetherAnswer(raw: unknown): TogetherAnswer | null {
  if (!isRecord(raw) || typeof raw.status !== 'number') return null;
  return {
    status: raw.status,
    hasBody: Object.hasOwn(raw, 'body') && raw.body !== undefined,
    body: raw.body,
    etag: typeof raw.etag === 'string' && raw.etag !== '' ? raw.etag : undefined,
    asOf: typeof raw.asOf === 'string' ? raw.asOf : undefined,
    reportedAt: typeof raw.reportedAt === 'string' ? raw.reportedAt : undefined,
  };
}

const isPlainStamp = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_STAMP_CHARS && !v.includes('\\');

function withFreshStamps(
  cached: unknown,
  url: string,
  stamps: { readonly asOf?: string; readonly reportedAt?: string },
): { readonly ok: true; readonly body: unknown } | { readonly ok: false } {
  const isTrpc = url.startsWith('/api/trade/trpc/');
  const target = isTrpc
    ? isRecord(cached) && isRecord(cached.result) && isRecord(cached.result.data)
      ? cached.result.data
      : null
    : isRecord(cached)
      ? cached
      : null;
  if (target !== null) {
    // Refuse a 304 that omits a stamp the cached envelope carried so a reader never sees a stale clock.
    if (isPlainStamp(target.asOf) && stamps.asOf === undefined) return { ok: false };
    if (isPlainStamp(target.reportedAt) && stamps.reportedAt === undefined) return { ok: false };
  }
  const patch: Record<string, string> = {};
  if (stamps.asOf !== undefined) patch.asOf = stamps.asOf;
  if (stamps.reportedAt !== undefined) patch.reportedAt = stamps.reportedAt;
  if (Object.keys(patch).length === 0) return { ok: true, body: cached };
  if (target === null) return { ok: false };
  if (isTrpc && isRecord(cached) && isRecord(cached.result)) {
    return {
      ok: true,
      body: { ...cached, result: { ...cached.result, data: { ...target, ...patch } } },
    };
  }
  return { ok: true, body: { ...target, ...patch } };
}

export function parsedResponse({
  body,
  status,
  id,
}: {
  readonly body: unknown;
  readonly status: number;
  readonly id: string | null;
}): Response {
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify(body)));
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const headers: Record<string, string> = id
    ? { 'content-type': 'application/json', 'x-request-id': id }
    : { 'content-type': 'application/json' };
  const response = new Response(stream, { status, headers });
  parsedBodies.set(response, body);
  return response;
}

const materialize = (settled: Settled | null): Response | null => {
  if (settled === null) return null;
  return 'response' in settled ? settled.response.clone() : parsedResponse(settled);
};

const settlePart = (part: QueuedPart, settled: Settled | null): void => {
  for (const waiter of part.waiters) waiter.resolve(materialize(settled));
};

const rejectPart = (part: QueuedPart, error: Error): void => {
  for (const waiter of part.waiters) waiter.reject(error);
};

export function gatherer(
  send: (url: string, token: string, signal?: AbortSignal) => Promise<Response>,
  opts: { readonly cacheMax?: number } = {},
) {
  const maxEntries = opts.cacheMax ?? CACHE_MAX;
  const groups = new Map<string, Group>();
  // Keyed by `${token}\0${url}` so changing sign-in or token never exposes a previous person's cached payload.
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, number>();
  let apartUntil = 0;

  const cacheKey = (token: string, url: string) => `${token}\0${url}`;

  const hasGroupForToken = (owner: string): boolean => {
    for (const group of groups.values()) if (group.token === owner) return true;
    return false;
  };

  function pruneIdleTokens(keep: string): void {
    for (const key of cache.keys()) {
      const sep = key.indexOf('\0');
      const owner = sep >= 0 ? key.slice(0, sep) : '';
      if (owner !== keep && !hasGroupForToken(owner) && !inFlight.has(owner)) cache.delete(key);
    }
  }

  function cacheGet(token: string, url: string): CacheEntry | undefined {
    const key = cacheKey(token, url);
    const entry = cache.get(key);
    if (!entry) return undefined;
    cache.delete(key);
    cache.set(key, entry);
    return entry;
  }

  function cacheSet(token: string, url: string, entry: CacheEntry): void {
    if (maxEntries <= 0) return;
    const key = cacheKey(token, url);
    cache.delete(key);
    cache.set(key, entry);
    if (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }

  async function leave(group: Group) {
    if (groups.get(group.key) !== group) return;
    groups.delete(group.key);
    clearTimeout(group.timer);
    const parts: QueuedPart[] = [];
    for (const part of group.parts.values()) {
      for (const waiter of part.waiters) {
        waiter.cleanup?.();
        waiter.cleanup = undefined;
        if (waiter.signal?.aborted) {
          part.waiters.delete(waiter);
          waiter.resolve(null);
        }
      }
      if (part.waiters.size > 0) parts.push(part);
    }
    while (parts.length > 0) {
      const some: BatchedPart[] = [];
      let length = DOOR.length;
      while (parts.length > 0 && some.length < MOST) {
        const next = parts[0];
        if (!next) break;
        const cached = cache.get(cacheKey(group.token, next.url));
        const etag = cached?.etag;
        const bars = isChart(next.url) ? `&bars=${some.length}:${cached?.barPrefix ?? '-'}` : '';
        const route = `ask=${parameter(next.url)}${bars}`;
        const validator = etag === undefined ? undefined : `inm=${parameter(`${some.length}:${etag}`)}`;
        length += 1 + route.length + (validator === undefined ? 0 : 1 + validator.length);
        if (some.length > 0 && length > LONGEST) break;
        parts.shift();
        some.push({ part: next, route, validator });
      }
      void ask(some, group.token);
    }
  }

  async function ask(parts: BatchedPart[], token: string) {
    const alone = () => parts.forEach(({ part }) => settlePart(part, null));
    const only = parts.length === 1 ? parts[0]?.part : undefined;
    if (only?.waiters.size === 1) return alone();
    const batchController = new AbortController();
    const inFlightCleanups: Array<() => void> = [];
    let remaining = 0;
    let unabortable = false;
    for (const { part } of parts) {
      for (const waiter of part.waiters) {
        if (!waiter.signal) {
          unabortable = true;
        } else if (!waiter.signal.aborted) {
          remaining += 1;
          const onAbort = () => {
            remaining -= 1;
            if (!unabortable && remaining === 0) batchController.abort(waiter.signal?.reason);
          };
          waiter.signal.addEventListener('abort', onAbort, { once: true });
          inFlightCleanups.push(() => waiter.signal?.removeEventListener('abort', onAbort));
        }
      }
    }
    if (!unabortable && remaining === 0) return alone();
    pruneIdleTokens(token);
    inFlight.set(token, (inFlight.get(token) ?? 0) + 1);
    try {
      // Several readers asked for the same URL. Falling back here would send one GET per reader.
      if (only) return settlePart(only, { response: await send(only.url, token, batchController.signal) });
      const params = parts.map(({ route }) => route);
      for (const { validator } of parts) if (validator !== undefined) params.push(validator);
      const response = await send(`${DOOR}?${params.join('&')}`, token, batchController.signal);
      if (response.status === 400 || response.status === 404) {
        apartUntil = Date.now() + APART_MS;
        return alone();
      }
      if (!response.ok) return parts.forEach(({ part }) => settlePart(part, { response }));
      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.answers)) return alone();
      const { answers } = payload;
      const id = response.headers.get('x-request-id');
      parts.forEach(({ part }, i) => {
        const { url } = part;
        const raw: unknown = answers[i];
        const said = parseTogetherAnswer(raw);
        if (!said) return settlePart(part, null);
        if (said.status === 304) {
          const entry = cacheGet(token, url);
          if (!entry || said.etag === undefined || entry.etag !== said.etag) return settlePart(part, null);
          const stamped = withFreshStamps(entry.body, url, { asOf: said.asOf, reportedAt: said.reportedAt });
          if (!stamped.ok) {
            cache.delete(cacheKey(token, url));
            return settlePart(part, null);
          }
          return settlePart(part, { status: 200, body: stamped.body, id });
        }
        let body = said.body;
        const barPrefix =
          isChart(url) && isRecord(raw) && typeof raw.barPrefix === 'string' && /^[\w-]{43}$/.test(raw.barPrefix)
            ? raw.barPrefix
            : undefined;
        if (!said.hasBody) {
          // A concurrent reply, eviction or sign-in change can invalidate the prefix we sent.
          // Ask for the full chart if this exact copy is no longer here.
          if (said.status !== 200 || !said.etag || !barPrefix || !isRecord(raw)) return settlePart(part, null);
          const entry = cacheGet(token, url);
          const rows: unknown = isRecord(entry?.body) ? entry.body.value : null;
          const end = raw.candleEnd;
          if (
            entry?.barPrefix !== barPrefix ||
            !Array.isArray(rows) ||
            rows.length !== raw.rowCount ||
            rows.length < 32 ||
            !isRecord(end) ||
            !Array.isArray(end.value) ||
            end.value.length !== 1
          )
            return settlePart(part, null);
          body = { ...end, value: [...rows.slice(0, -1), end.value[0]] };
        }
        if (said.status === 200) {
          if (said.etag !== undefined) cacheSet(token, url, { etag: said.etag, body, ...(barPrefix && { barPrefix }) });
        } else {
          cache.delete(cacheKey(token, url));
        }
        if (said.status < 200 || said.status > 599 || said.status === 204 || said.status === 205) return settlePart(part, null);
        settlePart(part, { status: said.status, body, id });
      });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error('no answer');
      for (const { part } of parts) rejectPart(part, failure);
    } finally {
      for (const cleanup of inFlightCleanups) cleanup();
      const left = (inFlight.get(token) ?? 1) - 1;
      if (left <= 0) inFlight.delete(token);
      else inFlight.set(token, left);
    }
  }

  /** The answer to this read out of the next question that many share, or nothing if it goes alone. */
  return (url: string, token: string | undefined, signal: AbortSignal | undefined): Promise<Response | null> | undefined => {
    if (signal?.aborted || !token || Date.now() < apartUntil || !isEligible(url)) return undefined;
    const wait = signal ? patience.get(signal) : undefined;
    const until = longWaits && LONG_PATH.test(url) ? longWaits : null;
    const lane: Lane = wait !== undefined ? 'company' : until ? 'burst:long' : burstOf(url);
    const groupKey = `${token}\0${lane}`;
    let group = groups.get(groupKey);
    if (wait !== undefined) {
      const leavesAt = performance.now() + wait;
      if (!group) {
        const created: Group = {
          key: groupKey,
          token,
          parts: new Map(),
          leavesAt,
          timer: undefined,
        };
        created.timer = setTimeout(() => void leave(created), wait);
        groups.set(groupKey, created);
        group = created;
      } else if (leavesAt < group.leavesAt) {
        clearTimeout(group.timer);
        group.leavesAt = leavesAt;
        const target = group;
        group.timer = setTimeout(() => void leave(target), wait);
      }
    } else if (!group) {
      const created: Group = {
        key: groupKey,
        token,
        parts: new Map(),
        leavesAt: 0,
        timer: undefined,
      };
      groups.set(groupKey, created);
      group = created;
      // Include synchronous reads and ownRead continuations after one await without starting a timer.
      const leaves = () => queueMicrotask(() => queueMicrotask(() => void leave(created)));
      if (until) void until.then(leaves);
      else leaves();
    }
    let part = group.parts.get(url);
    if (!part) {
      part = { url, waiters: new Set() };
      group.parts.set(url, part);
    }
    const ownGroup = group;
    const ownPart = part;
    return new Promise<Response | null>((resolve, reject) => {
      const waiter: Waiter = { signal, resolve, reject, cleanup: undefined };
      if (signal) {
        const onAbort = () => {
          waiter.cleanup = undefined;
          ownPart.waiters.delete(waiter);
          resolve(null);
          if (ownPart.waiters.size === 0 && ownGroup.parts.get(url) === ownPart) {
            ownGroup.parts.delete(url);
            if (ownGroup.parts.size === 0 && groups.get(groupKey) === ownGroup) {
              clearTimeout(ownGroup.timer);
              groups.delete(groupKey);
            }
          }
        };
        signal.addEventListener('abort', onAbort, { once: true });
        waiter.cleanup = () => signal.removeEventListener('abort', onAbort);
      }
      ownPart.waiters.add(waiter);
    });
  };
}
