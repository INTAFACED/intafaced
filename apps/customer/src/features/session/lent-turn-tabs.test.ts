import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createSessionController, createSessionRefresher, type ChannelLike, type LockManagerLike } from './session-restore';
import { lentTurn, TURN } from './lent-turn';

/**
 * One browser: its cookie, its turns, its storage, and the server that ends every sign-in of a person whose old cookie comes back too late. The film stands in
 * one tab, the desk it opens lies out of sight behind it, and another tab of the app opens at the same moment.
 */
const PERSON = '11111111-1111-4111-8111-111111111111';
type Heard = (e: { key: string; newValue: string }) => void;

function browser(answersAfter: () => Promise<void> = async () => undefined) {
  let cookie = 0, // the renewal this browser holds
    issued = 0,
    busy = 0,
    most = 0,
    burned = false,
    renewals = 0;
  const storage = new Set<Heard>(),
    held: (() => Promise<unknown>)[] = [],
    channels = new Set<ChannelLike>();
  let queue: Promise<unknown> = Promise.resolve();
  const locks: LockManagerLike = {
    request: <T>(_: string, callback: () => Promise<T>) => {
      const mine = queue.then(callback);
      queue = mine.catch(() => undefined);
      return mine;
    },
  };
  /** The server knows the cookie of this moment, and the one before it as long as its answer may still be on the way. */
  const fetcher: typeof fetch = async () => {
    const sent = cookie;
    most = Math.max(most, ++busy);
    renewals += 1;
    if (sent < issued - 1) burned = true;
    const next = sent === issued ? ++issued : issued;
    await answersAfter();
    busy -= 1;
    if (burned)
      return new Response(JSON.stringify({ error: { message: 'x', data: { intafacedCode: 'auth.session_reused' } } }), { status: 401 });
    cookie = next;
    const data = { userId: PERSON, accessToken: `in-${next}`, expiresAt: new Date(Date.now() + 900_000 + next * 1000).toISOString() };
    return new Response(JSON.stringify({ result: { data } }), { status: 200 });
  };
  /** Out of sight a page hears the other tabs. What it says itself, Chrome keeps until the page is seen. */
  const channel = (waits: (() => void)[] | null) => (): ChannelLike => {
    const mine: ChannelLike = {
      onmessage: null,
      close: () => channels.delete(mine),
      postMessage: (data) => {
        const send = (): void => [...channels].forEach((one) => one !== mine && one.onmessage?.({ data }));
        if (waits) waits.push(send);
        else send();
      },
    };
    channels.add(mine);
    return mine;
  };
  /** The film's side of it: `through.js` in the landing page. */
  let film: { free(): void } | null = null;
  const wants: Heard = ({ newValue }) => {
    const [word, id] = newValue.split(' ');
    if (word === 'done') film?.free();
    if (word !== 'wants') return;
    void locks.request('turn', () => new Promise<void>((free) => ((film = { free }), write(`yours ${id}`))));
  };
  const write = (newValue: string): void => [...storage, wants].forEach((tell) => tell({ key: TURN, newValue }));
  vi.stubGlobal('addEventListener', (_: string, f: Heard) => storage.add(f));
  vi.stubGlobal('removeEventListener', (_: string, f: Heard) => storage.delete(f));
  vi.stubGlobal('localStorage', { setItem: (_: string, v: string) => write(v), getItem: () => null });
  const opens = (turns: LockManagerLike, waits: (() => void)[] | null) =>
    createSessionController({
      refresher: createSessionRefresher({ fetch: fetcher, locks: turns, retryDelayMs: 0 }),
      openChannel: channel(waits),
      tabMemory: { read: () => null, write: () => undefined },
    });
  const kept: (() => void)[] = [];
  return {
    tab: () => opens(locks, null),
    /** Its own turn never comes as long as it isn't seen. */
    ahead: () =>
      opens(
        lentTurn({
          request: <T>(_: string, callback: () => Promise<T>) =>
            new Promise<T>((done) => void held.push(async () => done(await callback()))),
        }),
        kept,
      ),
    see: () => {
      for (const go of held.splice(0)) void go();
      for (const send of kept.splice(0)) send();
    },
    filmCloses: () => film?.free(),
    lent: () => film !== null,
    told: () => ({ most, burned, renewals, newest: `in-${issued}` }),
  };
}
const holds = (page: ReturnType<ReturnType<typeof browser>['tab']>) => page.getState().session;

beforeEach(() => void vi.stubGlobal('BroadcastChannel', undefined));
afterEach(() => vi.unstubAllGlobals());

// Catches: the desk behind the film and another tab renewing one sign-in at once, which the server takes for a stolen cookie and signs the person out everywhere;
// and one of the two left with the sign-in the other has just ended.
it.each(['the desk behind the film first', 'the other tab first'])('one after the other, and both are in: %s', async (first) => {
  const b = browser(() => new Promise((r) => queueMicrotask(r))),
    ahead = b.ahead(),
    tab = b.tab(),
    both = first.startsWith('the desk') ? [ahead, tab] : [tab, ahead];
  await Promise.all(both.map((page) => page.start()));
  b.see();
  await vi.waitFor(() => expect([holds(ahead)?.accessToken, holds(tab)?.accessToken]).toEqual([b.told().newest, b.told().newest]));
  // Two tabs that open together renew twice in a row today as well. What must never be is both at once.
  expect(b.told()).toMatchObject({ most: 1, burned: false, renewals: 2 });
  expect([holds(ahead)?.userId, holds(tab)?.userId]).toEqual([PERSON, PERSON]);
  for (const page of both) page.stop();
});

// Catches: a turn that dies with the film's page and never comes back, so that no tab can renew again; and a person signed out because the answer to the desk
// behind that page went lost with it.
it('goes on to the next tab when the film is closed in the middle of it', async () => {
  let answer = (): void => undefined;
  const b = browser(() => (b.told().renewals === 1 ? new Promise<void>((r) => (answer = r)) : Promise.resolve())),
    ahead = b.ahead();
  void ahead.start();
  await vi.waitFor(() => expect(b.told().renewals).toBe(1));
  const tab = b.tab(),
    opened = tab.start();
  expect(b.lent()).toBe(true);
  // Chrome ends the page out of sight together with the one that opened it: nobody hears its answer any more.
  ahead.stop();
  b.filmCloses();
  await opened;
  expect(holds(tab)?.userId).toBe(PERSON);
  expect(b.told().burned).toBe(false);
  answer();
  tab.stop();
});
