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
const PLACES = ['/api/v1/venue/', '/api/trade/trpc/'];
const DOOR = '/api/v1/together';

const patience = new WeakMap<AbortSignal, number>();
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

type Waiting = { readonly answer: Promise<Response | null>; readonly settle: (answer: Response | null | Promise<never>) => void };

export function gatherer(send: (url: string, token: string) => Promise<Response>) {
  const groups = new Map<string, { readonly parts: Map<string, Waiting>; leavesAt: number; timer: ReturnType<typeof setTimeout> }>();
  let apartUntil = 0;

  async function leave(token: string) {
    const parts = [...(groups.get(token)?.parts ?? [])];
    groups.delete(token);
    while (parts.length > 0) {
      const some: typeof parts = [];
      let length = DOOR.length;
      while (parts[0] && some.length < MOST) {
        length += encodeURIComponent(parts[0][0]).length + 5;
        if (some.length > 0 && length > LONGEST) break;
        some.push(parts.shift()!);
      }
      void ask(some, token);
    }
  }

  async function ask(parts: [string, Waiting][], token: string) {
    const alone = () => parts.forEach(([, one]) => one.settle(null));
    if (parts.length === 1) return alone();
    try {
      const response = await send(`${DOOR}?${parts.map(([url]) => `ask=${encodeURIComponent(url)}`).join('&')}`, token);
      if (response.status === 400 || response.status === 404) {
        apartUntil = Date.now() + APART_MS;
        return alone();
      }
      if (!response.ok) return parts.forEach(([, one]) => one.settle(response.clone()));
      const { answers } = (await response.json()) as { answers: ({ status: number; body: unknown } | null)[] };
      const id = response.headers.get('x-request-id');
      parts.forEach(([, one], i) => {
        const said = answers[i];
        one.settle(
          said ? new Response(JSON.stringify(said.body), { status: said.status, headers: id ? { 'x-request-id': id } : {} }) : null,
        );
      });
    } catch (error) {
      for (const [, one] of parts) one.settle(Promise.reject(error instanceof Error ? error : new Error('no answer')));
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
    if (same) return same.answer.then((answer) => answer?.clone() ?? null);
    let settle: Waiting['settle'] = () => undefined;
    const answer = new Promise<Response | null>((yes) => (settle = yes));
    group.parts.set(url, { answer, settle });
    return answer.then((said) => said?.clone() ?? null);
  };
}
