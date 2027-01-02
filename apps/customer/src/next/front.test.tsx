// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toldAtTheDoor } from './base/ended-by-freeze';
import type { ProductProps } from './base/house';
import { still } from './base/known';
import type { Plug } from './plug';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
/** `entry`: what the page that stands now gives its desk. A page that loads anew has its own. */
const born = vi.hoisted(() => ({
  desk: 0,
  seen: '',
  desks: undefined as string | undefined,
  entry: null as typeof import('./base/desk-entry') | null,
}));
vi.mock('./ui/desk', async () => {
  const { useContext, useEffect, useLayoutEffect, useState } = await import('react');
  born.entry ??= await import('./base/desk-entry');
  return {
    default: ({ at, under, leave }: ProductProps) => {
      const [n] = useState(() => (born.desk += 1)),
        seat = useContext(born.entry!.DeskSeat),
        entry = useContext(born.entry!.DeskEntry);
      // what a box of the desk finds when it measures itself
      useLayoutEffect(() => void (born.seen = document.getElementById('film-held') ? 'held' : 'shown'), []);
      // The desk brings its way back to Home by itself, once it stands.
      useEffect(() => void import('./desk-way'), []);
      return (
        <main
          data-desk={n}
          data-market={at?.market}
          data-under={String(!!under)}
          data-seat={seat ? `${seat.desk} ${seat.box}` : undefined}
          data-searches={entry ? String(entry.searching()) : undefined}
        >
          <button onClick={() => leave?.({ room: 'door' })}>Sign in</button>
          <button onClick={() => leave?.({ room: 'money' })}>Money</button>
          <button onClick={() => leave?.({ room: 'activity' })}>Activity</button>
          <button onClick={() => leave?.({ room: 'home' })}>Home</button>
        </main>
      );
    },
  };
});
vi.mock('./ui/glass', async () => {
  const { useContext, useLayoutEffect } = await import('react');
  born.entry ??= await import('./base/desk-entry');
  return {
    default: ({ leave, at }: ProductProps) => {
      const entry = useContext(born.entry!.DeskEntry);
      // how the desk stands when Home first measures itself
      useLayoutEffect(() => void (born.desks = document.querySelector<HTMLElement>('main[data-desk]')?.style.display), []);
      return (
        <main data-home={at?.room} data-searches={entry ? String(entry.searching()) : undefined}>
          <button onClick={() => leave?.({ room: 'door' })}>Sign in</button>
          <button onClick={() => leave?.({ room: 'money' })}>Money</button>
          <button onClick={() => leave?.({ room: 'activity' })}>Activity</button>
          <button onClick={() => leave?.({ room: 'desk' })}>Desk</button>
        </main>
      );
    },
  };
});
vi.mock('./ui/door', () => ({
  default: ({
    goOn,
    leave,
    back,
    turn,
  }: {
    goOn(at: { at: 'in'; new: boolean; back?: string }): void;
    leave(): void;
    back: string | null;
    turn(part: string): void;
  }) => (
    <form data-door={back}>
      <button type="button" onClick={() => turn('new')}>
        Create an account
      </button>
      <button type="button" onClick={() => goOn({ at: 'in', new: location.pathname === '/register', ...(back ? { back } : {}) })}>
        Go on
      </button>
      <button type="button" onClick={leave}>
        Close
      </button>
    </form>
  ),
}));

const DESK = '/trade/futures?symbol=ETH-PERP';
const plug = partial<Plug>({
  mode: 'practice',
  who: still({ is: 'known', value: { as: 'visitor', name: null, blocked: null }, at: 0 }),
  markets: still({ is: 'known', value: [], at: 0 }),
  quotes: still({ is: 'known', value: {}, at: 0 }),
});
let root: Root;
const settled = () => act(async () => vi.dynamicImportSettled());
const press = async (words: string): Promise<void> => {
  const all = [...document.querySelectorAll('button')].filter((b) => b.textContent === words && !b.closest('[inert],[data-shut]'));
  await act(async () => all.at(-1)!.click());
  await settled();
};
const stands = () => document.querySelector<HTMLElement>('main[data-desk]');
async function open(href: string): Promise<void> {
  history.replaceState(null, '', href);
  const { Front } = await import('./front');
  await act(async () => root.render(<Front plug={plug} door={{} as Parameters<typeof Front>[0]['door']} />));
  await settled();
}
beforeEach(() => {
  born.desk = 0;
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
// Each arrival is a page of its own. What one of them hears with goes with it, or the next one's keys would end there.
type Hears = [string, EventListenerOrEventListenerObject, (boolean | AddEventListenerOptions)?];
const heard: Hears[] = [],
  hears = window.addEventListener as (...one: Hears) => void;
window.addEventListener = (...one: Hears) => {
  if (one[0] === 'keydown') heard.push(one);
  hears.apply(window, one);
};
afterEach(() => heard.splice(0).forEach((one) => window.removeEventListener(...one)));
afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  sessionStorage.clear();
});

// Catches: Home behind the form for somebody who pressed "Sign in" on the desk, a desk that begins anew afterwards, and one that takes keys meanwhile.
it.each(['Go on', 'Close'])('signing in from the desk keeps that desk behind the form, and "%s" leads back to it', async (way) => {
  await open(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
  await press('Sign in');
  expect(location.pathname).toBe('/login');
  expect(document.querySelector<HTMLElement>('[data-door]')?.dataset.door).toBe(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'true' });
  expect(document.querySelector('[data-home]')).toBeNull();
  await press(way);
  expect(location.pathname + location.search).toBe(DESK);
  expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
});

// Catches: a new account that lands on the full desk and finds no place to begin (2 of 5 newcomers), and an order begun as a visitor that is left behind.
it.each([
  [false, '/home'],
  [true, '/trade/futures'],
])('a new account from the desk, with an order begun there: %s, goes on at %s', async (begun, there) => {
  const { begunOrder } = await import('./base/begun-order');
  await open('/trade/futures?symbol=BTC-PERP');
  begunOrder.set('desk/1/BTC-PERP', begun);
  await press('Sign in');
  await press('Create an account');
  await press('Go on');
  begunOrder.set('desk/1/BTC-PERP', false);
  expect(location.pathname).toBe(there);
});

// Catches: a reload at the form that puts Home behind it, and Home's own form that suddenly stands over the desk.
it('the address of the form says which room stands behind it', async () => {
  await open(`/login?${new URLSearchParams({ redirect: DESK }).toString()}`);
  expect(stands()?.dataset).toMatchObject({ market: 'ETH-PERP', under: 'true' });
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await open('/home');
  await press('Sign in');
  expect(document.querySelector('[data-home]')).not.toBeNull();
  expect(stands()).toBeNull();
});

// Catches: Money or Activity pressed while signed out, and Home for whoever then signed in or made an account; and a desk that gives way to Home
// behind the form, because the form's address now names another room.
it.each([
  ['/home', 'Money', '/money'],
  ['/home', 'Activity', '/money/activity'],
  [DESK, 'Money', '/money'],
])('from %s the press on %s leads there after signing in, also with a new account', async (from, room, there) => {
  for (const ways of [['Go on'], ['Create an account', 'Go on']]) {
    await open(from);
    await press(room);
    const under = () => (from === DESK ? stands()?.dataset['under'] : String(!!document.querySelector('[data-home]')));
    expect(under()).toBe('true');
    for (const way of ways) {
      expect(document.querySelector<HTMLElement>('[data-door]')?.dataset['door']).toBe(there);
      expect(under()).toBe('true');
      await press(way);
    }
    expect(location.pathname).toBe(there);
    expect(document.querySelector<HTMLElement>('[data-home]')?.dataset['home']).toBe(room.toLowerCase());
    await act(async () => root.unmount());
    root = createRoot(document.getElementById('root')!);
  }
});

it.each(['/home', DESK])('who closes the form is still on %s', async (from) => {
  await open(from);
  await press('Money');
  await press('Close');
  expect(location.pathname + location.search).toBe(from);
  if (from === DESK) expect(stands()?.dataset).toMatchObject({ desk: '1', market: 'ETH-PERP', under: 'false' });
  else expect(document.querySelector<HTMLElement>('[data-home]')?.dataset['home']).toBe('home');
});

/** As the page itself begins: the words of the film are heard before anything is drawn. */
async function arrive(href: string, who: 'a visitor' | 'signed in'): Promise<void> {
  vi.resetModules();
  born.entry = await import('./base/desk-entry');
  history.replaceState(null, '', href);
  const { pageSession } = await import('../features/session/page-session'),
    now = pageSession.getState();
  if (who === 'signed in')
    vi.spyOn(pageSession, 'getState').mockReturnValue({ ...now, session: partial<NonNullable<typeof now.session>>({ userId: 'u-1' }) });
  const { begin, comeAlong, Front } = await import('./front');
  comeAlong();
  begin();
  await act(async () => root.render(<Front plug={plug} door={{} as Parameters<typeof Front>[0]['door']} />));
  await settled();
}
const here = () => location.pathname + location.search + location.hash;

// Catches: Pro's two linked intervals waiting for their chart to mount, or a different market being guessed on a reload.
it.each(['pro', 'execution', '2'])('starts only the linked chart feeds for layout %s', async (layout) => {
  await arrive('/trade/futures?from=film&place=positions&layout=' + layout, 'signed in');
  const { askFirstChart } = await import('./front');
  const candles = vi.fn<Plug['candles']>(() =>
    Object.assign(still({ is: 'known' as const, value: [], at: 1 }), { older: async () => false }),
  );
  vi.useFakeTimers();
  try {
    const desk = { ...plug, candles };
    askFirstChart(desk);
    expect(candles.mock.calls).toEqual([['BTC-PERP', '1m', 'chart']]);
    vi.advanceTimersByTime(0);
    const steps = layout === '2' ? ['1m'] : ['1m', '15m', '4h'];
    expect(candles.mock.calls).toEqual(steps.map((step) => ['BTC-PERP', step, 'chart']));
    candles.mockClear();
    const kept: Plug['kept'] = <T,>() => ({ ...still<T>({ is: 'known', value: { all: [] } as T, at: 1 }), set: vi.fn() });
    askFirstChart({ ...desk, kept });
    vi.advanceTimersByTime(0);
    expect(candles.mock.calls).toEqual([['BTC-PERP', '1m', 'chart']]);
    candles.mockClear();
    askFirstChart(desk);
    history.replaceState(null, '', DESK);
    vi.advanceTimersByTime(0);
    expect(candles.mock.calls).toEqual([['BTC-PERP', '1m', 'chart']]);
    candles.mockClear();
    askFirstChart(desk);
    vi.advanceTimersByTime(0);
    expect(candles).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a visitor or another room asking for an account, and long lists that wait for a total that is there.
it.each([
  ['/home', 'signed in', true],
  ['/home', 'a visitor', false],
  ['/trade', 'signed in', false],
] as const)('%s for %s asks for the total before it is drawn: %s', async (href, who, asks) => {
  const { pageSession } = await import('../features/session/page-session'),
    now = pageSession.getState();
  vi.spyOn(pageSession, 'getState').mockReturnValue({
    ...now,
    session: who === 'signed in' ? partial<NonNullable<typeof now.session>>({ userId: 'u-1' }) : null,
  });
  history.replaceState(null, '', href);
  const together = await import('../shared/together'),
    holds = vi.spyOn(together, 'holdsLong').mockClear();
  const { askFirstHome } = await import('./front');
  const tells = new Set<() => void>();
  let is: ReturnType<Plug['holdings']['read']> = { is: 'loading' };
  const holdings: Plug['holdings'] = {
    read: () => is,
    watch: (tell) => (tells.add(tell), () => void tells.delete(tell)),
  };
  askFirstHome({ ...plug, holdings });
  expect([tells.size > 0, holds.mock.calls.length > 0]).toEqual([asks, asks]);
  if (!asks) return;
  let over = false;
  void holds.mock.calls[0]![0].then(() => (over = true));
  await Promise.resolve();
  expect(over).toBe(false);
  is = { is: 'known', value: [], at: 1 };
  for (const tell of [...tells]) tell();
  await settled();
  expect([over, tells.size]).toEqual([true, 0]);
});

// Catches: an arrival that a reload plays again, another desk than the film's after it, and any change for whoever comes without the film.
it('whoever comes from the film sits at the desk, and the words are gone from the address', async () => {
  const film = `${DESK}&from=film&place=history&exit=target&layout=2`;
  // The head script hides the page for them. It is shown together with the desk, and before the desk measures itself.
  document.head.append(Object.assign(document.createElement('link'), { id: 'film-held' }));
  await arrive(film, 'a visitor');
  expect(born.seen).toBe('shown');
  expect(document.getElementById('film-held')).toBeNull();
  expect(here()).toBe('/trade/futures');
  expect(stands()?.dataset).toMatchObject({ desk: '1', under: 'false', seat: 'flow history', searches: 'false' });
  expect(stands()?.dataset['market']).toBeUndefined();

  // the page loads again at the address that it has now
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await arrive(here(), 'a visitor');
  expect(here()).toBe('/trade/futures');
  expect(stands()?.dataset).toMatchObject({ seat: 'flow null' });

  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await arrive(film, 'signed in');
  expect(here()).toBe('/trade/futures');
  expect(stands()?.dataset).toMatchObject({ seat: 'flow history' });

  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  localStorage.clear();
  sessionStorage.clear();
  await arrive(DESK, 'a visitor');
  expect(stands()?.dataset['seat']).toBeUndefined();
});

// Catches: "$100" that arrives as "$1" before the desk stands, and a page that changes its size meanwhile.
it('leaves digits and signs to a search that is on its way, on the page as it really begins', async () => {
  await arrive('/?from=film&place=search&layout=2', 'a visitor');
  const { pageSize } = await import('./base/size'),
    { searchHeld } = await import('./base/desk-entry'),
    was = pageSize.read(),
    hits = (key: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  expect([was === null, searchHeld()]).toEqual([false, true]);
  for (const key of '-+-0-') hits(key);
  expect(pageSize.read()).toBe(was);
  hits('Escape');
  hits('-');
  expect(pageSize.read()).toBeLessThan(was!);
  hits('0');
  expect(pageSize.read()).toBe(was);
});

// Catches: what was typed on the desk's first picture dropped once the app is here, or held for ever where no search takes it; and an Escape there that is forgotten.
it.each([
  ['/trade/perps?symbol=ETH-PERP', 'gold', 'true'],
  ['/?from=film&place=search', 'gold', 'true'],
  ['/?from=film&place=search', null, 'false'],
  ['/market', 'gold', 'true'],
  ['/market', null, 'false'],
  ['/login', 'gold', undefined],
])('takes over what the head script held for the search: at %s, %s', async (to, words, searches) => {
  const { default: keys } = await import('./frame/keys');
  keys(true);
  const line = document.querySelector<HTMLInputElement>('html > input')!;
  if (words) line.value = words;
  else line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await arrive(to, 'a visitor');
  const page = stands() ?? document.querySelector<HTMLElement>('main[data-home]');
  expect([page?.dataset['searches'], window.__ifcKeys]).toEqual([searches, undefined]);
  expect(document.querySelector<HTMLInputElement>('html > input')?.value).toBe(searches === 'true' ? words : undefined);
  await act(async () => root.unmount());
  expect(document.querySelector('html > input')).toBeNull();
  root = createRoot(document.getElementById('root')!);
});

it('"Search" in the film is the search from the press on, and "Me" is the door for a visitor and the account for whoever has one', async () => {
  await arrive('/?from=film&place=search&layout=2', 'a visitor');
  expect(stands()?.dataset).toMatchObject({ seat: 'flow null', searches: 'true' });

  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await arrive('/?from=film&place=me&layout=2', 'a visitor');
  expect(document.querySelector<HTMLElement>('[data-door]')?.dataset['door']).toBe('/trade/futures');
  expect(stands()?.dataset).toMatchObject({ under: 'true', seat: 'flow null' });

  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await arrive('/?from=film&place=me&layout=2', 'signed in');
  expect(here()).toBe('/uc/account');
  expect(document.querySelector('[data-door]')).toBeNull();
  expect(document.querySelector<HTMLElement>('[data-home]')?.dataset['home']).toBe('account');
});

// Catches: whoever started straight on the desk waited a third of a second on their first way Home, with everything standing still, until Home was built.
it('Home stands ready, hidden, once somebody sits on the desk, and the way there shows that same one', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await open(DESK);
  expect(document.querySelector('[data-home]')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(1_600));
  vi.useRealTimers();
  await settled();
  const home = document.querySelector<HTMLElement>('main[data-home]');
  expect(home?.style.display).toBe('none');
  expect(stands()?.style.display).toBe('');
  expect(location.pathname + location.search).toBe(DESK);
  await press('Home');
  expect(document.querySelector('main[data-home]')).toBe(home);
  expect(home?.style.display).toBe('');
});

// Catches: the first way to the desk waited one to four seconds for its files and for all of it to be built.
it('the desk stands ready, hidden, once Home rests, and the way there shows that same one', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  await open('/home');
  await act(() => vi.advanceTimersByTimeAsync(1_000));
  expect(stands()).toBeNull();
  // The files of the desk come outside of the clock, so each step of it gets a turn.
  for (let step = 0; step < 20; step++) {
    await act(() => vi.advanceTimersByTimeAsync(100));
    await settled();
  }
  vi.useRealTimers();
  const desk = stands();
  expect(desk?.style.display).toBe('none');
  expect(document.querySelector<HTMLElement>('main[data-home]')?.style.display).toBe('');
  expect(location.pathname).toBe('/home');
  await press('Desk');
  expect(stands()).toBe(desk);
  expect(desk?.style.display).toBe('');
});

// Catches: a desk that is hidden and stood up again around Home's first measuring. The browser then lays all of it out anew, 25 to 40 ms inside the press.
it('the desk that folds away stands before Home measures anything', async () => {
  const pen = new Proxy({}, { get: (_, what) => () => (what === 'createLinearGradient' ? { addColorStop: () => undefined } : undefined) });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as CanvasRenderingContext2D);
  vi.stubGlobal('Path2D', function Path2D() {
    return pen;
  });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 300));
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue(Object.assign([new DOMRect(0, 0, 300, 300)], { item: () => null }));
  try {
    await arrive(DESK, 'a visitor');
    const desk = stands()!;
    desk.className = 'summit';
    desk.insertAdjacentHTML('beforeend', '<div class="box"><div class="panel"></div></div>'.repeat(3));
    await press('Home');
    expect(document.querySelector('[data-home]')).not.toBeNull();
    expect([born.desks, desk.classList.contains('leaving')]).toEqual(['', true]);
    // Nothing on it comes in anew, and nothing that all of it inherits is said: either would make the browser look at every part of it again.
    expect([desk.classList.contains('anew'), desk.inert, desk.style.pointerEvents]).toEqual([false, false, '']);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

// Catches: a payment that stays open on a device that a freeze signed out, with the name and the sum on it. A sheet that closes steps back in the browser,
// and that calls the way to the door off.
it('begins again at the door on a device that a freeze signed out, also when a sheet closes meanwhile, and once only', async () => {
  const replace = vi.spyOn(location, 'replace').mockImplementation(() => undefined),
    from = plug.who;
  try {
    Object.assign(plug, { who: still({ is: 'known', value: { as: 'visitor', name: null, blocked: null, ended: 'freeze' }, at: 0 }) });
    await open('/money?part=pay&to=somebody');
    const door = '/login?redirect=%2Fmoney';
    expect(replace.mock.calls).toEqual([[door]]);
    expect(toldAtTheDoor()).toBe(true);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(replace.mock.calls).toEqual([[door], [door]]);
    await act(async () => root.unmount());
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(replace).toHaveBeenCalledTimes(2);
  } finally {
    Object.assign(plug, { who: from });
    replace.mockRestore();
  }
});
