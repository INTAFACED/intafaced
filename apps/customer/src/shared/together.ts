import { isRecord } from '@intafaced/contracts/guards';

/**
 * What an open page asks again and again goes out together: one question to our trading service every two seconds, instead of ten
 * a second. Only a read that came back by itself waits for company. What somebody waits for, and everything that writes, goes alone.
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
const PLACES = ['/api/v1/venue/', '/api/trade/trpc/'];
const DOOR = '/api/v1/together';

const patience = new WeakMap<AbortSignal, number>();
const parsedBodies = new WeakMap<Response, unknown>();

/** Returns the already-parsed JSON body attached to a gathered Response so api.ts skips JSON.stringify + JSON.parse. */
export function readParsedBody(response: Response): { readonly ok: true; readonly body: unknown } | { readonly ok: false } {
  return parsedBodies.has(response) ? { ok: true, body: parsedBodies.get(response) } : { ok: false };
}

/** This signal's next reads come back by themselves, so they may wait this long for others to go with. */
export const mayWait = (signal: AbortSignal, ms = COMPANY_MS): void => void patience.set(signal, ms);
/** A signal of that kind for reads that nobody ends early. */
export function inCompany(): AbortSignal {
  const { signal } = new AbortController();
  mayWait(signal);
  return signal;
}

/** How long until the last beat before `waitMs` from now, so that whatever comes back every two seconds comes back together. */
export function untilBeat(waitMs: number, now = performance.now()): number {
  if (waitMs < BEAT_MS) return waitMs;
  const left = Math.floor((now + waitMs) / BEAT_MS) * BEAT_MS - now;
  return left < waitMs / 2 ? left + BEAT_MS : left;
}

type Settled = { readonly status: number; readonly body: unknown; readonly id: string | null } | { readonly response: Response };
type Waiting = { readonly answer: Promise<Settled | null>; readonly settle: (answer: Settled | null | Promise<never>) => void };
type CacheEntry = { readonly etag: string; readonly body: unknown };
type BatchedPart = { readonly url: string; readonly waiting: Waiting; readonly etag: string | undefined };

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

function parsedResponse({ body, status, id }: { readonly body: unknown; readonly status: number; readonly id: string | null }): Response {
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

export function gatherer(send: (url: string, token: string) => Promise<Response>, opts: { readonly cacheMax?: number } = {}) {
  const maxEntries = opts.cacheMax ?? CACHE_MAX;
  const groups = new Map<string, { readonly parts: Map<string, Waiting>; leavesAt: number; timer: ReturnType<typeof setTimeout> }>();
  // Keyed by `${token}\0${url}` so changing sign-in or token never exposes a previous person's cached payload.
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, number>();
  let apartUntil = 0;

  const cacheKey = (token: string, url: string) => `${token}\0${url}`;

  function pruneIdleTokens(keep: string): void {
    for (const key of cache.keys()) {
      const sep = key.indexOf('\0');
      const owner = sep >= 0 ? key.slice(0, sep) : '';
      if (owner !== keep && !groups.has(owner) && !inFlight.has(owner)) cache.delete(key);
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

  async function leave(token: string) {
    const parts = [...(groups.get(token)?.parts ?? [])];
    groups.delete(token);
    while (parts.length > 0) {
      const some: BatchedPart[] = [];
      let length = DOOR.length;
      while (parts.length > 0 && some.length < MOST) {
        const next = parts[0];
        if (!next) break;
        const [url, waiting] = next;
        const etag = cache.get(cacheKey(token, url))?.etag;
        const askLen = encodeURIComponent(url).length + 5;
        const inmLen = etag === undefined ? 0 : encodeURIComponent(`${some.length}:${etag}`).length + 5;
        length += askLen + inmLen;
        if (some.length > 0 && length > LONGEST) break;
        parts.shift();
        some.push({ url, waiting, etag });
      }
      void ask(some, token);
    }
  }

  async function ask(parts: BatchedPart[], token: string) {
    const alone = () => parts.forEach(({ waiting }) => waiting.settle(null));
    if (parts.length === 1) return alone();
    pruneIdleTokens(token);
    inFlight.set(token, (inFlight.get(token) ?? 0) + 1);
    try {
      const params = parts.map(({ url }) => `ask=${encodeURIComponent(url)}`);
      parts.forEach(({ etag }, idx) => {
        if (etag !== undefined) params.push(`inm=${encodeURIComponent(`${idx}:${etag}`)}`);
      });
      const response = await send(`${DOOR}?${params.join('&')}`, token);
      if (response.status === 400 || response.status === 404) {
        apartUntil = Date.now() + APART_MS;
        return alone();
      }
      if (!response.ok) return parts.forEach(({ waiting }) => waiting.settle({ response }));
      const payload: unknown = await response.json();
      if (!isRecord(payload) || !Array.isArray(payload.answers)) return alone();
      const { answers } = payload;
      const id = response.headers.get('x-request-id');
      parts.forEach(({ url, waiting }, i) => {
        const said = parseTogetherAnswer(answers[i]);
        if (!said) return waiting.settle(null);
        if (said.status === 304) {
          const entry = cacheGet(token, url);
          if (!entry || said.etag === undefined || entry.etag !== said.etag) return waiting.settle(null);
          const stamped = withFreshStamps(entry.body, url, { asOf: said.asOf, reportedAt: said.reportedAt });
          if (!stamped.ok) {
            cache.delete(cacheKey(token, url));
            return waiting.settle(null);
          }
          return waiting.settle({ status: 200, body: stamped.body, id });
        }
        if (!said.hasBody) return waiting.settle(null);
        if (said.status === 200) {
          if (said.etag !== undefined) cacheSet(token, url, { etag: said.etag, body: said.body });
        } else {
          cache.delete(cacheKey(token, url));
        }
        if (said.status < 200 || said.status > 599 || said.status === 204 || said.status === 205) return waiting.settle(null);
        waiting.settle({ status: said.status, body: said.body, id });
      });
    } catch (error) {
      for (const { waiting } of parts) waiting.settle(Promise.reject(error instanceof Error ? error : new Error('no answer')));
    } finally {
      const left = (inFlight.get(token) ?? 1) - 1;
      if (left <= 0) inFlight.delete(token);
      else inFlight.set(token, left);
    }
  }

  /** The answer to this read out of the next question that many share, or nothing if it goes alone. */
  return (url: string, token: string | undefined, signal: AbortSignal | undefined): Promise<Response | null> | undefined => {
    const wait = signal && patience.get(signal);
    if (wait === undefined || !token || Date.now() < apartUntil || !PLACES.some((place) => url.startsWith(place))) return undefined;
    const leavesAt = performance.now() + wait;
    let group = groups.get(token);
    if (!group || leavesAt < group.leavesAt) {
      clearTimeout(group?.timer);
      group = { parts: group?.parts ?? new Map<string, Waiting>(), leavesAt, timer: setTimeout(() => void leave(token), wait) };
      groups.set(token, group);
    }
    const same = group.parts.get(url);
    if (same) return same.answer.then(materialize);
    let settle: Waiting['settle'] = () => undefined;
    const answer = new Promise<Settled | null>((yes) => (settle = yes));
    group.parts.set(url, { answer, settle });
    return answer.then(materialize);
  };
}
