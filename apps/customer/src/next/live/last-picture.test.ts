// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetDeviceSessionKeys } from '../../shared/device-session-key';
import type { Frame } from '../frame/frame';
import { TOO_OLD_MS as shownFor } from '../frame/last';
import type { Known, Plug } from '../plug';
import {
  createLastPicture,
  DRAWN_MS,
  liesOf,
  ofNow,
  SETTLED_MS,
  TOO_OLD_MS,
  tradesOf,
  type Draw,
  type Of,
  type Stands,
} from './last-picture';
import { EVERY_MS, QUIET_MS } from './last-picture-take';
import type { Store } from './store';

const here = <T>(first: T): Store<T> & { set(next: T): void } => {
  let now = first;
  const all = new Set<() => void>();
  return {
    read: () => now,
    watch: (f) => {
      all.add(f);
      return () => void all.delete(f);
    },
    set(next) {
      now = next;
      for (const f of all) f();
    },
  };
};
const ANN = 'intafaced.next.ann.last-picture',
  BEN = 'intafaced.next.ben.last-picture',
  NOBODY = 'intafaced.next.visitor.last-picture';
const stops: (() => void)[] = [];
const visit = (user: string | null, account: string | null = user && `${user}:one`, visits = user === null) => {
  const whose = {
      userId: here(user),
      account: here(account),
      visits: here(visits),
      hidden: here(false),
      fresh: here(true),
      trades: here<Stands>({}),
      lies: here<Stands>({}),
    },
    { keep, start, follow, sends, moved } = createLastPicture(whose);
  stops.push(start(), follow());
  return {
    ...whose,
    sends,
    moved,
    keep: async (draw: Draw, of: Of = 'last') => {
      stops.push(keep(of, draw));
      // The file that takes it comes once the room has settled.
      await vi.advanceTimersByTimeAsync(4_000);
      await vi.dynamicImportSettled();
    },
  };
};
const picture = () => Promise.resolve({ picture: new Blob(['hers']), at: Date.now(), market: 'BTC-PERP' });
const note = (account: string, file: string, at: unknown = Date.now()) =>
  JSON.stringify({ account, at, in: ['s', `/last-picture/${file}`] });
/** The browser's own store. */
let store: Map<string, string> | null = null;
const stores = {
  open: () => {
    const all = (store ??= new Map());
    return Promise.resolve({
      put: (file: string, is: Response) => is.text().then((text) => void all.set(file, text)),
      keys: () => Promise.resolve([...all.keys()].map((file) => ({ url: `https://a.b${file}` }))),
      delete: (one: { url: string }) => Promise.resolve(all.delete(new URL(one.url).pathname)),
    });
  },
  delete: () => Promise.resolve((store = null)),
};
const files = () => [...(store?.keys() ?? [])];
const see = (is: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => is });
  document.dispatchEvent(new Event('visibilitychange'));
};
/** Somebody looks at another tab. */
const leaves = async () => {
  see('hidden');
  await vi.advanceTimersByTimeAsync(5);
};
const kept = () => Object.keys(localStorage).filter((name) => name.endsWith('-picture'));

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('caches', stores);
  store = null;
  see('visible');
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('is taken when nobody looks, and in a quiet moment for a page that is only closed', async () => {
  const draw = vi.fn(picture),
    ann = visit('ann');
  await ann.keep(draw);
  for (let at = 0; at < 30_000; at += 1_000) {
    dispatchEvent(new Event('pointermove'));
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(draw).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(QUIET_MS + 5_000);
  expect(draw.mock.calls).toEqual([['ann']]);
  const [file] = files();
  expect(JSON.parse(localStorage.getItem(ANN)!)).toEqual({
    account: 'ann:one',
    at: expect.any(Number),
    market: 'BTC-PERP',
    stands: {},
    in: ['intafaced.last-picture', file],
  });
  expect(store!.get(file!)).toBe('hers');
  await vi.advanceTimersByTimeAsync(EVERY_MS - 20_000);
  expect(draw).toHaveBeenCalledTimes(1);
  await leaves();
  expect(draw).toHaveBeenCalledTimes(2);
  // The newer one alone.
  expect(files()).toHaveLength(1);
  expect(files()).not.toEqual([file]);
});

// Catches: half of one market's chart and half of another's, because somebody pressed on while the picture was being taken step by step.
it('is thrown away when a hand comes back in the middle of it', async () => {
  const first = Promise.withResolvers<Awaited<ReturnType<typeof picture>>>();
  const draw = vi.fn(picture).mockReturnValueOnce(first.promise);
  await visit('ann').keep(draw);
  await vi.advanceTimersByTimeAsync(QUIET_MS + 5_000);
  expect(draw).toHaveBeenCalledTimes(1);
  dispatchEvent(new Event('pointerdown'));
  first.resolve(await picture());
  await vi.advanceTimersByTimeAsync(5);
  expect(kept()).toEqual([]);
  await vi.advanceTimersByTimeAsync(QUIET_MS + 5_000);
  expect(draw).toHaveBeenCalledTimes(2);
  expect(kept()).toEqual([ANN]);
});

// Catches: no picture for whoever only looks in for a moment and changes the tab before the file that takes it is here, or before all prices are.
it('is taken of a page that went out of sight before it was ready', async () => {
  see('hidden');
  let ready = false;
  const draw = vi.fn(() => (ready ? picture() : Promise.resolve(null)));
  await visit('ann').keep(draw);
  await vi.advanceTimersByTimeAsync(5);
  expect(draw).toHaveBeenCalledTimes(1);
  ready = true;
  await vi.advanceTimersByTimeAsync(4_000);
  expect(kept()).toEqual([ANN]);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(draw).toHaveBeenCalledTimes(2);
});

// Catches: the last person's screen left on the device after they signed out, for whoever signs in next, or after their account changed.
it('is gone at sign-out, at another account and for the next person', async () => {
  const ann = visit('ann');
  await ann.keep(picture);
  await leaves();
  expect(kept()).toEqual([ANN]);
  // Until the exchange has answered nobody knows which account it is. That is no change.
  ann.account.set(null);
  ann.account.set('ann:one');
  expect(kept()).toEqual([ANN]);
  expect(files()).toHaveLength(1);
  ann.account.set('ann:copy');
  expect(kept()).toEqual([]);
  await vi.advanceTimersByTimeAsync(5);
  expect(files()).toEqual([]);

  see('visible');
  await vi.advanceTimersByTimeAsync(20_000);
  await leaves();
  expect(kept()).toEqual([ANN]);
  expect(files()).toHaveLength(1);
  forgetDeviceSessionKeys();
  expect(kept()).toEqual([]);
  await vi.advanceTimersByTimeAsync(5);
  expect(files()).toEqual([]);

  localStorage.setItem(ANN, note('ann:one', 'ann'));
  localStorage.setItem(NOBODY, note('visitor', 'nobody'));
  // Until the server has answered nobody knows, and then nobody is signed in any more, though nobody signed out.
  const ben = visit(null);
  ben.visits.set(false);
  localStorage.setItem(ANN, note('ann:one', 'ann'));
  ben.account.set(null);
  expect(kept()).toHaveLength(2);
  ben.visits.set(true);
  expect(kept()).toEqual([NOBODY]);
  ben.userId.set('ben');
  expect(kept()).toEqual([]);
  localStorage.setItem(BEN, note('ben:one', 'ben'));
  localStorage.setItem(ANN, note('ann:one', 'ann'));
  store = new Map([
    ['/last-picture/ben', 'his'],
    ['/last-picture/ann', 'hers'],
  ]);
  localStorage.setItem(ANN, note('ann:one', 'ann'));
  const again = visit('ben');
  expect(kept()).toEqual([BEN]);
  await vi.advanceTimersByTimeAsync(5);
  expect(files()).toEqual(['/last-picture/ben']);
  // A file that no note names stayed behind when a page was closed in the middle.
  store = new Map([
    ['/last-picture/ben', 'his'],
    ['/last-picture/ann', 'hers'],
  ]);
  see('visible');
  await again.keep(picture);
  expect(files()).toEqual(['/last-picture/ben']);
});

// Catches: a picture that stays on the page, and its file on the device, because another tab had already taken the note away or a page was closed before
// it wrote one.
it.each<[string, (now: ReturnType<typeof visit>) => void]>([
  ['somebody signs out', () => forgetDeviceSessionKeys()],
  ['nobody is signed in any more', (now) => (now.userId.set(null), now.account.set(null))],
  ['somebody else is', (now) => (now.userId.set('ben'), now.account.set('ben:one'))],
  ['they hide their amounts', (now) => now.hidden.set(true)],
  ['their account changes', (now) => now.account.set('ann:copy')],
])('takes the picture and its file away when %s, whether or not a note is left', async (what, change) => {
  for (const left of [true, false]) {
    const away = vi.fn(),
      ann = visit('ann');
    window.__ifcFrame = { who: 'ann', away } as never;
    if (left) localStorage.setItem(ANN, note('ann:one', 'ann'));
    store = new Map([['/last-picture/ann', 'hers']]);
    change(ann);
    await vi.advanceTimersByTimeAsync(5);
    // A new account of theirs is seen by its note: without one the other tab, which took it away, has told this page (`frame/last.ts`).
    if (left || what !== 'their account changes') expect([away.mock.calls.length > 0, files(), kept()]).toEqual([true, [], []]);
    for (const stop of stops.splice(0)) stop();
    localStorage.clear();
  }
});
// Catches: the screen of whom the page was told first, over that of whom the app then finds here.
it('leaves the page when the app finds somebody else here than it was shown to', () => {
  for (const [user, goes] of [
    ['ann', false],
    ['ben', true],
    [null, true],
  ] as const) {
    const away = vi.fn();
    window.__ifcFrame = { who: 'ann', away } as never;
    visit(user);
    expect(away.mock.calls.length > 0).toBe(goes);
    for (const stop of stops.splice(0)) stop();
  }
});
it('clears a file without a note away at the next visit, whoever that is', async () => {
  for (const user of ['ann', 'ben', null]) {
    store = new Map([['/last-picture/ann', 'hers']]);
    visit(user);
    await vi.advanceTimersByTimeAsync(5);
    expect(files()).toEqual([]);
  }
});

// Catches: the wallet before in a tab that nobody looked at since, whose picture is then the first thing after a reload, with other money in it.
it('is left only by a tab that stands on the account they chose last', async () => {
  const first = visit('ann');
  await first.keep(picture);
  const second = visit('ann');
  await second.keep(picture);
  second.account.set(null);
  second.account.set('ann:two');
  // The first tab has heard nothing of it. It may lose its wallet for a moment and have it back.
  first.account.set(null);
  first.account.set('ann:one');
  stops.splice(2).forEach((stop) => stop());
  await leaves();
  expect(kept()).toEqual([]);
  expect(files()).toEqual([]);
  // One that opened before the change, and knew its wallet only after it.
  const late = visit('ann', null);
  localStorage.setItem(ANN.replace('picture', 'account'), 'ann:three');
  late.account.set('ann:one');
  see('visible');
  await late.keep(picture);
  await leaves();
  expect(kept()).toEqual([]);
  // And whoever really changes it there has it again.
  late.account.set('ann:four');
  see('visible');
  await vi.advanceTimersByTimeAsync(20_000);
  await leaves();
  expect(JSON.parse(localStorage.getItem(ANN)!)).toMatchObject({ account: 'ann:four' });
  // A person who signs out and in again in this tab is no newcomer to it.
  forgetDeviceSessionKeys();
  late.userId.set(null);
  late.account.set(null);
  expect(Object.keys(localStorage)).toEqual([]);
  late.userId.set('ann');
  late.account.set('ann:four');
  see('visible');
  await vi.advanceTimersByTimeAsync(20_000);
  await leaves();
  expect(kept()).toEqual([ANN]);
});

// Catches: one room's picture that takes the other's away, and Home's left behind where the desk's is deleted.
it("keeps the desk's and Home's beside each other, and takes both away together", async () => {
  const HOME = ANN.replace('last-', 'home-');
  const both = async () => {
    const ann = visit('ann');
    // One room after the other.
    for (const of of ['last', 'home'] as const) {
      await ann.keep(picture, of);
      await leaves();
      see('visible');
      stops.pop()!();
    }
    expect(kept().sort()).toEqual([HOME, ANN]);
    expect(files()).toHaveLength(2);
    return ann;
  };
  for (const end of [
    (ann: ReturnType<typeof visit>) => ann.account.set('ann:copy'),
    (ann: ReturnType<typeof visit>) => ann.hidden.set(true),
    (ann: ReturnType<typeof visit>) => (ann.userId.set('ben'), ann.account.set('ben:one')),
    () => forgetDeviceSessionKeys(),
  ]) {
    end(await both());
    expect(kept()).toEqual([]);
    await vi.advanceTimersByTimeAsync(5);
    expect(files()).toEqual([]);
    for (const stop of stops.splice(0)) stop();
  }
  // On the desk every box says itself what isn't of now, and Home doesn't.
  const later = visit('ann'),
    draw = vi.fn(picture);
  later.fresh.set(false);
  await later.keep(draw, 'home');
  await leaves();
  expect(draw).not.toHaveBeenCalled();
  later.fresh.set(true);
  await vi.advanceTimersByTimeAsync(4_000);
  expect(kept()).toEqual([HOME]);
  // One that is too old, or of another account, takes the other along.
  for (const is of [note('ann:one', 'ann', Date.now() - TOO_OLD_MS), note('ann:copy', 'ann')]) {
    localStorage.setItem(ANN, note('ann:one', 'ann'));
    localStorage.setItem(HOME, is);
    visit('ann');
    expect(kept()).toEqual([]);
  }
});

// Catches: somebody's screen that stays on a device for good because they never came back: only its own person would have taken it away.
it('is deleted after seven days by whoever opens the app, before anybody has said who that is', async () => {
  const opens = async () => {
    store = new Map([['/last-picture/ann', 'hers']]);
    visit(null, null, false);
    await vi.advanceTimersByTimeAsync(5);
    return [kept().length, files().length];
  };
  localStorage.setItem(ANN, note('ann:one', 'ann', Date.now() - TOO_OLD_MS + 60_000));
  expect(await opens()).toEqual([1, 1]);
  localStorage.setItem(ANN, note('ann:one', 'ann', Date.now() - TOO_OLD_MS));
  expect(await opens()).toEqual([0, 0]);
  // Nobody can say how old this one is.
  localStorage.setItem(ANN, note('ann:one', 'ann', null).replace('null', '"?"'));
  expect(await opens()).toEqual([0, 0]);
  expect(TOO_OLD_MS).toBe(shownFor);
});

// Catches: amounts on the device of somebody who asked that nobody sees them.
it('is gone and never taken while their amounts are hidden', async () => {
  const ann = visit('ann'),
    draw = vi.fn(picture);
  await ann.keep(draw);
  await leaves();
  expect(kept()).toEqual([ANN]);
  ann.hidden.set(true);
  expect(kept()).toEqual([]);
  see('visible');
  await vi.advanceTimersByTimeAsync(2 * EVERY_MS);
  await leaves();
  expect(draw).toHaveBeenCalledTimes(1);
  expect(kept()).toEqual([]);
});

// Catches: Ann's screen kept under Ben's name or under another account, because one changed while the picture was drawn.
it.each([
  ['somebody else', (now: ReturnType<typeof visit>) => (now.userId.set('ben'), now.account.set('ben:one'))],
  ['another account', (now: ReturnType<typeof visit>) => now.account.set('ann:copy')],
  ['nobody', (now: ReturnType<typeof visit>) => (now.userId.set(null), now.account.set(null))],
  ['hidden amounts', (now: ReturnType<typeof visit>) => now.hidden.set(true)],
])('keeps nothing when it is %s by the time it is drawn', async (_, change) => {
  let done!: (is: { picture: Blob }) => void;
  const ann = visit('ann');
  await ann.keep(() => new Promise((go) => (done = go)));
  await leaves();
  change(ann);
  done({ picture: new Blob(['hers']) });
  await vi.advanceTimersByTimeAsync(5);
  expect(kept()).toEqual([]);
  expect(files()).toEqual([]);
});

// Catches: the same while the file is being written: it would lie there without a note, and nobody would ever take it away.
it('leaves no file behind when somebody signs out while it is written', async () => {
  const ann = visit('ann');
  let written!: () => void;
  const open = stores.open;
  vi.stubGlobal('caches', {
    ...stores,
    open: async () => {
      const all = await open();
      return {
        ...all,
        put: async (file: string, is: Response) => (await all.put(file, is), await new Promise<void>((go) => (written = go))),
      };
    },
  });
  await ann.keep(picture);
  await leaves();
  expect(files()).toHaveLength(1);
  ann.userId.set(null);
  ann.account.set(null);
  written();
  await vi.advanceTimersByTimeAsync(5);
  expect(kept()).toEqual([]);
  expect(files()).toEqual([]);
});

// Catches: the charts of whoever was here before in the next one's picture. A tab that nobody looks at gets no frames, so they still stand there.
it.each([
  ['nobody is signed in', (now: ReturnType<typeof visit>) => (now.userId.set(null), now.account.set(null), now.visits.set(true)), NOBODY],
  // Until the server has answered nobody knows who it is, and that may take longer than the page needs for being drawn.
  [
    'nobody is signed in, said late',
    async (now: ReturnType<typeof visit>) => {
      now.userId.set(null);
      now.account.set(null);
      see('visible');
      await vi.advanceTimersByTimeAsync(DRAWN_MS + 100);
      see('hidden');
      now.visits.set(true);
    },
    NOBODY,
  ],
  ['somebody else is here', (now: ReturnType<typeof visit>) => (now.userId.set('ben'), now.account.set('ben:one')), BEN],
  ['their account is another one', (now: ReturnType<typeof visit>) => now.account.set('ann:two'), ANN],
])('is taken only once the page was drawn again after %s', async (_, change, name) => {
  const waiting: FrameRequestCallback[] = [],
    frame = (f: FrameRequestCallback) => (document.visibilityState === 'visible' ? Number(setTimeout(() => f(0), 16)) : waiting.push(f)),
    looks = async (ms: number) => {
      see('visible');
      waiting.splice(0).forEach(frame);
      await vi.advanceTimersByTimeAsync(ms);
    };
  vi.stubGlobal('requestAnimationFrame', frame);
  const draw = vi.fn<Draw>(() => Promise.resolve(null)),
    ann = visit('ann');
  await ann.keep(draw);
  await leaves();
  expect(draw).toHaveBeenCalledTimes(1);
  draw.mockImplementation(picture);
  await change(ann);
  await vi.advanceTimersByTimeAsync(60_000);
  expect([draw.mock.calls.length, kept()]).toEqual([1, []]);
  // The page was only just drawn again, and its small charts come one after the other.
  await looks(DRAWN_MS / 2);
  await leaves();
  expect([draw.mock.calls.length, kept()]).toEqual([1, []]);
  await looks(DRAWN_MS + 100);
  await leaves();
  expect([draw.mock.calls.length, kept()]).toEqual([2, [name]]);
});

it('keeps nothing as long as nobody can say whose account it is, and a visitor’s own', async () => {
  const draw = vi.fn(picture),
    ann = visit('ann', null);
  await ann.keep(draw);
  await leaves();
  expect(draw).not.toHaveBeenCalled();
  see('visible');
  const nobody = visit(null);
  await nobody.keep(draw);
  await leaves();
  expect(kept()).toEqual([NOBODY]);
});

// Catches: Home as it stood on their last visit kept as if it were of now, and the curve of another account that is still drawn while nobody can say what this
// one has in all.
it.each<[string, Record<string, Known<unknown>>, boolean]>([
  ['everything is read', {}, true],
  ['the sum is of the last visit', { account: { is: 'old', value: { equity: '5', everything: '9' }, at: 1 } }, false],
  ['the sum isn’t known in all', { account: { is: 'known', value: { equity: '5', forCoins: '4', inTrading: null }, at: 1 } }, false],
  ['the coins are still being read', { holdings: { is: 'loading' } }, false],
  ['the trades can’t be read', { positions: { is: 'unknown', why: 'No answer.' } }, false],
  ['the last 24 hours are of the last visit', { day: { is: 'old', value: {}, at: 1 } }, false],
  ['nobody can say the last 24 hours', { day: { is: 'unknown', why: 'Their line begins today.' } }, true],
])('knows whether Home is of now: %s', (_, is, may) => {
  const now = (value: unknown = []) => here<Known<unknown>>({ is: 'known', value, at: 1 }),
    seen = { account: now({ equity: '5', everything: '9' }), holdings: now(), positions: now(), day: now() };
  for (const [name, one] of Object.entries(is)) seen[name as keyof typeof seen].set(one);
  expect(ofNow((one) => one.read(), seen as NonNullable<Plug['seen']>)).toBe(may);
});

/** One that was taken while this was open and lay there. */
const taken = async (of: Of, trades: Stands, lies: Stands = {}) => {
  const ann = visit('ann');
  ann.trades.set(trades);
  ann.lies.set(lies);
  await vi.advanceTimersByTimeAsync(SETTLED_MS + 100);
  await ann.keep(picture, of);
  await leaves();
  expect(kept()).toHaveLength(1);
  return ann;
};
// Catches: a trade that was closed, on the picture of a page that was closed or loaded again right after the press.
it('is gone the moment an order or a payment leaves, and none is taken until what it changed is read', async () => {
  const ann = await taken('last', { positions: 1 });
  see('visible');
  let answer!: (said: string) => void;
  const said = ann.sends(() => new Promise<string>((tell) => (answer = tell)));
  // Not a moment later: the page may be gone by then.
  expect(kept()).toEqual([]);
  // However long the answer takes.
  await vi.advanceTimersByTimeAsync(60_000);
  await leaves();
  expect(kept()).toEqual([]);
  see('visible');
  answer('closed');
  expect(await said).toBe('closed');
  await vi.advanceTimersByTimeAsync(SETTLED_MS - 100);
  await leaves();
  expect(kept()).toEqual([]);
  see('visible');
  await vi.advanceTimersByTimeAsync(200);
  await leaves();
  expect(kept()).toEqual([ANN]);
});
it('goes on when sending failed, and says so to whoever sent it', async () => {
  const ann = await taken('last', {});
  see('visible');
  await expect(ann.sends(() => Promise.reject(new Error('no line')))).rejects.toThrow('no line');
  await vi.advanceTimersByTimeAsync(SETTLED_MS + 100);
  await leaves();
  expect(kept()).toEqual([ANN]);
});
// Catches: a stop that was hit, a fill or a payment that came by itself or from another device, still open or still missing on the picture.
it.each<[string, Of, 'trades' | 'lies', Stands]>([
  ['a trade', 'last', 'trades', { positions: 2, orders: 1, fills: 1 }],
  ['a stop', 'last', 'trades', { positions: 1, orders: 2, fills: 1 }],
  ['one that was in and out again', 'last', 'trades', { positions: 1, orders: 1, fills: 2 }],
  ['a payment', 'home', 'lies', { holdings: 2 }],
])('is gone with %s, wherever that came from', async (_, of, which, next) => {
  const ann = await taken(of, { positions: 1, orders: 1, fills: 1 }, { holdings: 1 });
  see('visible');
  // An answer that can't be read for a moment is no change.
  ann[which].set({});
  expect(kept()).toHaveLength(1);
  ann[which].set(next);
  expect(kept()).toEqual([]);
  await leaves();
  expect(kept()).toEqual([]);
});
// Catches: a closed trade that stands on the picture over the real screen, because it was closed while this browser was shut.
it('is gone with the first answer that says otherwise at the next visit, and stays with one that agrees', async () => {
  const away = vi.fn();
  (await taken('last', { positions: 1, orders: 1 })).trades.set({ positions: 1, orders: 1 });
  for (const stop of stops.splice(0)) stop();
  window.__ifcFrame = { away, who: 'ann' } as Partial<Frame> as Frame;
  try {
    const ann = visit('ann');
    ann.trades.set({ orders: 1 });
    ann.trades.set({ positions: 1, orders: 1 });
    expect([kept(), away.mock.calls]).toEqual([[ANN], []]);
    for (const stop of stops.splice(0)) stop();
    const later = visit('ann');
    later.trades.set({ orders: 1 });
    later.trades.set({ positions: 2, orders: 1 });
    expect(kept()).toEqual([]);
    // It is still theirs, so what they pressed on it to open still opens.
    expect(away.mock.calls).toEqual([[true]]);
  } finally {
    delete window.__ifcFrame;
  }
});
it('goes when the page is closed after a payment that nothing watched', async () => {
  const ann = await taken('home', {}, { holdings: 1 });
  for (const stop of stops.splice(2)) stop();
  see('visible');
  ann.lies.set({ holdings: 2 });
  dispatchEvent(new Event('pagehide'));
  expect(kept()).toEqual([]);
});
// Catches: a picture that goes with every price, or one that stays although something was traded.
it('knows a trade, an order and a payment from a price', () => {
  const known = <T>(value: T) => here<Known<T>>({ is: 'known', value, at: 0 }) as never;
  const get = <T>(one: Store<T>): T => one.read();
  const trades = (at: { size?: string; pnl?: string; stop?: string; fill?: string } = {}) =>
    tradesOf(get, {
      positions: known([{ market: 'BTC-PERP', side: 'long', size: at.size ?? '1', entry: '64000', pnl: at.pnl ?? '5' }]),
      orders: known([{ id: 'a', size: '1', filled: '0', price: null, trigger: at.stop ?? '60000' }]),
      fills: known([{ id: at.fill ?? 'x' }, { id: 'before' }]),
    });
  expect(trades({ pnl: '9' })).toEqual(trades());
  for (const other of [{ size: '0.5' }, { stop: '61000' }, { fill: 'y' }]) expect(trades(other)).not.toEqual(trades());
  const lies = (trading: string, wallet: string) =>
    liesOf(
      get,
      known([
        { asset: 'USDC', where: 'trading', amount: trading },
        { asset: 'USDC', where: 'wallet', amount: wallet },
      ]),
    );
  expect(lies('101', '7')).toEqual(lies('100', '7'));
  expect(lies('100', '8')).not.toEqual(lies('100', '7'));
  const waits = here<Known<never>>({ is: 'loading' } as never) as never;
  expect([tradesOf(get, { positions: waits, orders: waits, fills: waits }), liesOf(get, waits)]).toEqual([{}, {}]);
});
