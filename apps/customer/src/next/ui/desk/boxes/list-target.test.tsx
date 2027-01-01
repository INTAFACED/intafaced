// @vitest-environment happy-dom
/** Where a press in a list goes. The boxes, their menus and what is kept are the real ones; what stands in them is only a name to press. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act, useContext, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { Engine, Shell, useShell } from '../core.tsx';
import { makeDrafts } from '../drafts.ts';
import { FrameContext } from '../parts';
import { Bench, BenchContext, Desk, useBench } from './Boxes.tsx';
import { Inside } from './BoxMenu.tsx';
import { DeskBar } from './DeskBar.tsx';
import type { Box } from './desks.ts';
import { KINDS, marks } from './kinds.ts';
import type { KeysAsk } from './order-ask.tsx';

vi.mock('../parts/index', async () => {
  const { KINDS } = await import('./kinds.ts');
  const { Linked } = await import('../parts/linked.tsx');
  const { useShell } = await import('../core.tsx');
  /** Like the real one: another market is another form, and what is typed is kept for its market and its panel. */
  const Form = ({ market, seat }: { market: string; seat: string }): JSX.Element => {
    const { drafts } = useShell(),
      [size, type] = useState(() => drafts?.read(market, seat)?.typed.size ?? '');
    return (
      <input
        aria-label="Size"
        value={size}
        onChange={(e) => {
          type(e.target.value);
          drafts?.keep(market, seat, e.target.value ? ({ typed: { size: e.target.value } } as never) : null);
        }}
      />
    );
  };
  /** As in History and Funding: their market names ask the desk itself, whatever group they stand in. */
  const Name = ({ coin }: { coin: string }): JSX.Element => {
    const { go } = useShell();
    return (
      <button data-coin={coin} onClick={() => go('desk', `${coin}-PERP`)}>
        {coin}
      </button>
    );
  };
  const Events = ({ id, market }: { id: string; market: string }): JSX.Element => (
    <section className="panel" data-panel={id} data-shows={market}>
      {['BTC', 'ETH', 'SOL'].map((coin) => (
        <Name key={coin} coin={coin} />
      ))}
    </section>
  );
  /** As a row of "What fits": it loads an example for its market into the order. */
  const Example = (): JSX.Element => {
    const { prepare } = useShell();
    return (
      <button data-try onClick={() => prepare({ market: 'ETH-PERP', action: 'Try trade' })}>
        Try ETH
      </button>
    );
  };
  const View = ({ id, seat, market, show }: { id: string; seat: string; market: string; show: (m: string) => void }): JSX.Element => {
    const frame = useContext(FrameContext);
    return (
      <Linked market={market} show={show}>
        <section className="panel" data-panel={id} data-shows={market}>
          {frame?.mark}
          {frame?.menu}
          {id.startsWith('ticket') && <Form key={market} market={market} seat={seat} />}
          <Example />
          {['BTC', 'ETH', 'SOL'].map((coin) => (
            <button key={coin} data-coin={coin} onClick={() => show(`${coin}-PERP`)}>
              {coin}
            </button>
          ))}
        </section>
      </Linked>
    );
  };
  return {
    default: Object.entries(KINDS)
      .filter(([kind]) => kind !== 'strip')
      .map(([kind, one]) => ({ kind, ...one, first: undefined, view: kind === 'history' || kind === 'funding' ? Events : View })),
  };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => {} };
};
const markets = ['BTC', 'ETH', 'SOL'].map((coin) =>
  partial<Market>({ id: `${coin}-PERP`, base: coin, open: true, kind: 'perp', group: 'crypto' }),
);
/** What the account keeps, so that a second start is a reload. */
let account: unknown;
const plugOf = (): Plug =>
  partial<Plug>({
    mode: 'test',
    who: live({ as: 'person', name: 'TEST', blocked: null }),
    markets: live(markets),
    quotes: live(Object.fromEntries(markets.map((m, i) => [m.id, partial<Quote>({ volume24h: String(9_000 - i) })]))),
    quote: () => live(partial<Quote>({})),
    watchlist: { ...live([]), set: () => {} },
    positions: live([]),
    orders: live([]),
    candles: () => ({ ...live([]), older: async () => false }),
    kept: ((key: string, none: unknown) =>
      key === 'desk:boxes'
        ? { read: () => ({ is: 'known', value: account ?? none, at: 0 }), watch: () => () => {}, set: (next: unknown) => (account = next) }
        : { ...live(none), set: () => {} }) as never,
  });

/** What the keys of the page go through. */
const asked: KeysAsk = { current: null };
let root: Root | undefined,
  bench: ReturnType<typeof useBench>,
  went: string[] = [];
const Hold = (): null => {
  bench = useBench();
  return null;
};
/** As Search and the bar above do: they stand in the main window and in no panel. */
const Found = (): JSX.Element => {
  const { go } = useShell();
  return (
    <button data-found onClick={() => go('desk', 'ETH-PERP')}>
      ETH
    </button>
  );
};
function SecondDesk({ desk }: { desk: string }): JSX.Element {
  const main = useBench(),
    [second] = useState(() => main.second(desk));
  return (
    <BenchContext.Provider value={second}>
      <div data-second>
        <DeskBar alone />
        <Desk />
      </div>
    </BenchContext.Provider>
  );
}
function Page({ plug, second }: { plug: Plug; second: string | null }): JSX.Element {
  const [market, turn] = useState('BTC-PERP'),
    [drafts] = useState(makeDrafts);
  const go = (page: string, id?: string): void => {
    went.push(`${page} ${id}`);
    if (id) turn(id);
  };
  const prepare = (intent: { market: string }): void => {
    went.push(`prepare ${intent.market}`);
    turn(intent.market);
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={{ page: 'desk', market, popup() {}, go, prepare, drafts, tell() {} } as never}>
        <Bench keys={asked}>
          <Hold />
          <div data-first>
            <DeskBar />
            <Desk />
          </div>
          <Found />
          {second && <SecondDesk desk={second} />}
        </Bench>
      </Shell.Provider>
    </Engine.Provider>
  );
}
const opens = async (second: string | null = null, plug = plugOf()): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root!.render(<Page plug={plug} second={second} />));
};
const box = (kind: string, link: Box['link'] = 1, market: string | null = null): Box => ({ kind, link, market, chosen: undefined });
/** One desk of their own: an order and a chart on BTC, a second chart for research, and the list. */
const deskWith = (kind: string, more: Partial<Record<string, Box>> = {}): unknown => {
  const boxes = { ticket1: box('ticket'), chart1: box('chart'), chart2: box('chart', 2), list1: box(kind), ...more };
  return {
    v: 2,
    on: 'own-1',
    all: [
      {
        id: 'own-1',
        name: 'Mine',
        made: null,
        at: Object.fromEntries(
          ['half', 'laptop', 'wide', 'ultra'].map((width) => [
            width,
            {
              tree: {
                dir: 'row',
                parts: Object.keys(boxes).map((id) => ({ g: 'g' + id, tabs: [id], on: id })),
                sizes: Object.keys(boxes).map(() => 600),
              },
              boxes,
            },
          ]),
        ),
      },
    ],
    gone: [],
    links: { 2: 'SOL-PERP' },
  };
};
const panel = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-panel="${id}"]`)!;
const shows = (id: string): string | undefined => panel(id).dataset.shows;
const press = (el: Element | null | undefined): Promise<void> => {
  if (!(el instanceof HTMLElement)) throw Error('nothing to press');
  return act(async () => el.click());
};
const mark = (id: string): HTMLElement | null => panel(id).querySelector<HTMLElement>('button.boxMark');
/** What the last small window said of its groups. */
let offered: string[] = [];
/** Opens a small window as the browser does, and presses the group in it. */
const aim = async (opener: HTMLElement, to: string): Promise<void> => {
  const pop = opener.ownerDocument.getElementById(opener.getAttribute('popovertarget')!)!;
  const toggle = (newState: string): Promise<void> =>
    act(async () => void pop.dispatchEvent(Object.assign(new Event('toggle'), { newState })));
  await toggle('open');
  const all = [...pop.querySelectorAll('.linkRow button')];
  offered = all.map((b) => b.getAttribute('title') ?? b.textContent ?? '');
  await press(all.find((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').startsWith(to)));
  await toggle('closed');
};
const menu = (id: string): HTMLElement => panel(id).querySelector<HTMLElement>('[data-menu]')!;

// The desk brings it once it stands.
beforeAll(() => Inside.prefetch());
beforeEach(() => {
  went = [];
  account = undefined;
  Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value() {}, configurable: true });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  vi.restoreAllMocks();
});

// Catches: an independent chart asking for its first prices only after the browser can draw its canvas.
it('starts the visible independent market while its panel is still empty and releases the read when the chart takes over', async () => {
  const frames: FrameRequestCallback[] = [];
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
  const plug = plugOf(),
    stop = vi.fn(),
    watch = vi.fn(() => stop);
  const candles = vi.spyOn(plug, 'candles').mockReturnValue({ read: () => ({ is: 'loading' }), watch, older: async () => false });
  account = deskWith('watchlist', { chart2: { ...box('chart', 0, 'ETH-PERP'), chosen: { step: '45m' } } });
  await opens(null, plug);
  expect(panel('chart2')).toBeNull();
  expect(document.querySelector('.chart.panel[data-market="ETH-PERP"]')).not.toBeNull();
  expect(candles.mock.calls).toEqual([['ETH-PERP', '15m', 'chart']]);
  expect(watch).toHaveBeenCalledTimes(1);
  expect(stop).not.toHaveBeenCalled();
  await act(async () => frames.splice(0).forEach((f) => f(performance.now())));
  expect(shows('chart2')).toBe('ETH-PERP');
  expect(stop).toHaveBeenCalledTimes(1);
});

// Catches: a separate Scan desk with no group marks silently moving a prepared order in the first window.
it('names the shared order in a fresh Scan window and waits for an explicit switch', async () => {
  await opens('scan');
  const scan = document.querySelector('[data-second] [data-panel="scanner1"]')!,
    order = panel('ticket1'),
    size = order.querySelector('input')!,
    eth = scan.querySelector('[data-coin=ETH]'),
    mark = scan.querySelector<HTMLElement>('.boxMark')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '777');
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(mark.textContent).toContain('Order · BTC');
  await press(eth);
  expect(question()?.textContent).toContain('from BTC-PERP to ETH-PERP');
  expect(went).toEqual([]);
  await press(question()?.querySelector('[data-start]'));
  expect(question()).toBeNull();
  expect([order.dataset.shows, size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);

  await aim(mark, 'Group 2');
  await press(eth);
  expect(question()).toBeNull();
  expect(scan.getAttribute('data-shows')).toBe('ETH-PERP');
  expect([order.dataset.shows, size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);

  await aim(mark, 'Group 1');
  await press(eth);
  expect(went).toEqual([]);
  await press(question()?.querySelector('.primary'));
  expect(question()).toBeNull();
  expect([order.dataset.shows, went]).toEqual(['ETH-PERP', ['desk ETH-PERP']]);
});

// Catches: a second window offering to switch the order after the first already moved on.
it('drops an unanswered switch if the main order changes', async () => {
  await opens('scan');
  await press(document.querySelector('[data-second] [data-panel="scanner1"] [data-coin=ETH]'));
  expect(document.querySelector('dialog[open]')).toBeTruthy();
  await press(panel('chart1').querySelector('[data-coin=SOL]'));
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(went).toEqual(['desk SOL-PERP']);
});

/** Takes a panel into a window of its own, as Alt O does. The window is a stand-in that shares this page's document. */
const takeOut = async (id: string): Promise<HTMLElement> => {
  const stand = document.createElement('div');
  stand.dataset.window = id;
  stand.innerHTML = '<div class="deskWindow"></div>';
  document.body.append(stand);
  const own = new EventTarget();
  let closed = false;
  const win = partial<Window>({
    get closed() {
      return closed;
    },
    innerWidth: 900,
    innerHeight: 600,
    document: partial<Document>({
      title: '',
      querySelector: (s: string) => stand.querySelector(s),
      documentElement: document.documentElement,
    }),
    addEventListener: own.addEventListener.bind(own),
    removeEventListener: own.removeEventListener.bind(own),
    close: () => void (closed = true),
  });
  bench.windows.set(id, win);
  await act(async () => void bench.store.leave(id));
  return stand;
};
const question = (): HTMLElement | null => document.querySelector<HTMLElement>('dialog[open]');
const typed = async (id: string, text: string): Promise<HTMLInputElement> => {
  const size = panel(id).querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, text);
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return size;
};
/** Presses a market in the small window of a head. */
const pickIn = async (opener: HTMLElement, coin: string): Promise<void> => {
  const pop = opener.ownerDocument.getElementById(opener.getAttribute('popovertarget')!)!;
  await act(async () => void pop.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'open' })));
  await press([...pop.querySelectorAll('.pickRow')].find((b) => b.querySelector('b')?.textContent === coin));
};
const EVERY = Object.keys(KINDS).filter((kind) => kind !== 'strip');

// Catches: a press on a position, a past order or a chart's market in another window taking a half-written order away in the first one.
it.each(EVERY)('a %s in a window of its own asks before it moves the order', async (kind) => {
  account = deskWith(kind);
  await opens();
  const size = await typed('ticket1', '777'),
    win = await takeOut('list1'),
    eth = () => win.querySelector('[data-coin=ETH]');
  await press(eth());
  expect(question()?.textContent).toContain('from BTC-PERP to ETH-PERP');
  expect(win.contains(question())).toBe(true);
  await press(question()?.querySelector('[data-start]'));
  expect(question()).toBeNull();
  expect([shows('ticket1'), size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);
  // The market that is already in the order needs no question.
  await press(win.querySelector('[data-coin=BTC]'));
  expect(question()).toBeNull();
  expect([shows('ticket1'), size.isConnected]).toEqual(['BTC-PERP', true]);

  went = [];
  await press(eth());
  await press(question()?.querySelector('.primary'));
  expect(question()).toBeNull();
  expect([shows('ticket1'), went]).toEqual(['ETH-PERP', ['desk ETH-PERP']]);
});

// Catches: a second desk that looks complete by itself moving the order of the first one.
it.each(EVERY)('a %s on a second desk asks before it moves the order', async (kind) => {
  account = deskWith(kind);
  await opens('own-1');
  const size = await typed('ticket1', '777'),
    eth = () => document.querySelector('[data-second] [data-panel="list1"] [data-coin=ETH]');
  await press(eth());
  expect(document.querySelector('[data-second]')!.contains(question())).toBe(true);
  expect([shows('ticket1'), size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);
  await press(question()?.querySelector('.primary'));
  expect([shows('ticket1'), went]).toEqual(['ETH-PERP', ['desk ETH-PERP']]);
});

// Catches: the question also in front of somebody who works in the first window, or who put a chart in a group to look around freely.
it('the first window and a chart in a research group change their market at once', async () => {
  account = deskWith('positions');
  await opens();
  const size = await typed('ticket1', '777'),
    win = await takeOut('chart2');
  await press(win.querySelector('[data-coin=ETH]'));
  await pickIn(win.querySelector<HTMLElement>('.boxMark')!, 'SOL');
  await pickIn(win.querySelector<HTMLElement>('.boxMark')!, 'ETH');
  expect(question()).toBeNull();
  expect(win.querySelector<HTMLElement>('[data-panel]')!.dataset.shows).toBe('ETH-PERP');
  expect([shows('ticket1'), size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);
  await press(panel('chart1').querySelector('[data-coin=SOL]'));
  await press(panel('list1').querySelector('[data-coin=ETH]'));
  expect(question()).toBeNull();
  expect(went).toEqual(['desk SOL-PERP', 'desk ETH-PERP']);
});

// Catches: the market picker in a chart's head going round the question.
it("the picker in a separate chart's head asks too", async () => {
  account = deskWith('positions');
  await opens();
  const win = await takeOut('chart1');
  await pickIn(win.querySelector<HTMLElement>('.boxMark')!, 'ETH');
  expect(question()?.textContent).toContain('from BTC-PERP to ETH-PERP');
  expect(went).toEqual([]);
  // The group changed under the question: what it said no longer holds.
  await act(async () => bench.store.link('@chart1', 2, 'BTC-PERP'));
  expect(question()).toBeNull();
  expect(shows('ticket1')).toBe('BTC-PERP');
});

// Catches: Positions in its own window losing its way back, or going back without a word over an order begun on the second market.
it('a position asks on the way there and on the way back, and the desk returns as it was', async () => {
  account = deskWith('positions');
  await opens();
  const win = await takeOut('list1'),
    eth = () => win.querySelector('[data-coin=ETH]'),
    before = bench.store.read().desk;
  await press(eth());
  expect(bench.store.read().turned).toBeNull();
  await press(question()?.querySelector('.primary'));
  expect(bench.store.read().turned).toMatchObject({ to: 'ETH-PERP', from: 'BTC-PERP' });
  const size = await typed('ticket1', '42');
  await press(eth());
  expect(question()?.textContent).toContain('from ETH-PERP to BTC-PERP');
  await press(question()?.querySelector('[data-start]'));
  expect([shows('ticket1'), size.value, bench.store.read().turned?.to]).toEqual(['ETH-PERP', '42', 'ETH-PERP']);
  await press(eth());
  await press(question()?.querySelector('.primary'));
  expect([shows('ticket1'), bench.store.read().turned, went]).toEqual(['BTC-PERP', null, ['desk ETH-PERP', 'desk BTC-PERP']]);
  expect(bench.store.read().desk).toEqual(before);
});

// Catches: a row of "What fits" in a separate Positions loading its example over an order that waits in the first window.
it.each(['alone', 'second'])('an example for another market asks first, with the panel %s', async (where) => {
  account = deskWith('positions');
  await opens(where === 'second' ? 'own-1' : null);
  const size = await typed('ticket1', '777'),
    there = where === 'second' ? document.querySelector<HTMLElement>('[data-second] [data-panel="list1"]')! : await takeOut('list1'),
    example = () => there.querySelector('[data-try]');
  await press(example());
  expect(question()?.textContent).toContain('from BTC-PERP to ETH-PERP');
  await press(question()?.querySelector('[data-start]'));
  expect([shows('ticket1'), size.value, size.isConnected, went]).toEqual(['BTC-PERP', '777', true, []]);
  await press(example());
  await press(question()?.querySelector('.primary'));
  expect([shows('ticket1'), went]).toEqual(['ETH-PERP', ['prepare ETH-PERP']]);
  // The order is on ETH now, so the next example changes no market and goes straight in.
  await press(example());
  expect(question()).toBeNull();
  expect(went).toEqual(['prepare ETH-PERP', 'prepare ETH-PERP']);
});

/** The order as it stands in `there`, a window or a desk. */
const orderIn = (there: ParentNode): string[] => {
  const one = there.querySelector<HTMLElement>('[data-panel^="ticket"]')!;
  return [one.dataset.shows!, one.querySelector('input')!.value];
};
const typedIn = async (there: ParentNode, text: string): Promise<void> => {
  const size = there.querySelector<HTMLInputElement>('[data-panel^="ticket"] input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, text);
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
};
const FROM_MAIN = {
  'a list': () => panel('list1').querySelector('[data-coin=ETH]'),
  'a chart': () => panel('chart1').querySelector('[data-coin=ETH]'),
  'an example': () => panel('list1').querySelector('[data-try]'),
  Search: () => document.querySelector('[data-found]'),
};

// Catches: an order begun on the second screen losing its market to a press on the first one.
it.each(Object.entries(FROM_MAIN))('%s in the main window asks while an order begun in another window would go along', async (_, eth) => {
  account = deskWith('watchlist');
  await opens();
  const win = await takeOut('ticket1');
  await typedIn(win, '777');
  await press(eth());
  expect(question()?.textContent).toContain('You began an order for BTC in another window.');
  expect(question()?.textContent).toContain('from BTC-PERP to ETH-PERP');
  expect(win.contains(question())).toBe(false);
  await press(question()?.querySelector('[data-start]'));
  expect([question(), orderIn(win), went]).toEqual([null, ['BTC-PERP', '777'], []]);
  await press(eth());
  await press(question()?.querySelector('.primary'));
  expect([question(), orderIn(win), went.length]).toEqual([null, ['ETH-PERP', ''], 1]);
  // Nothing is begun for ETH, so the way back needs no question, and what was typed for BTC is there again.
  await press(panel('chart1').querySelector('[data-coin=BTC]'));
  expect([question(), orderIn(win)]).toEqual([null, ['BTC-PERP', '777']]);
});

// Catches: ↑ and ↓ on a desk without a watchlist going round the question. The page hears them outside of every panel.
it('the market keys of the main window ask for an order begun in another window', async () => {
  account = deskWith('positions');
  await opens();
  const win = await takeOut('ticket1');
  await act(async () => asked.current!.go('desk', 'SOL-PERP'));
  expect([question(), orderIn(win)[0]]).toEqual([null, 'SOL-PERP']);
  await typedIn(win, '777');
  await act(async () => asked.current!.go('desk', 'ETH-PERP'));
  expect(question()?.textContent).toContain('from SOL-PERP to ETH-PERP');
  await press(question()?.querySelector('[data-start]'));
  expect(orderIn(win)).toEqual(['SOL-PERP', '777']);
});

// Catches: a position in the main window turning the order on another screen, there or back, without a word.
it('a position in the main window asks for an order begun in another window, there and back', async () => {
  account = deskWith('positions');
  await opens();
  const win = await takeOut('ticket1'),
    eth = () => panel('list1').querySelector('[data-coin=ETH]');
  await typedIn(win, '777');
  await press(eth());
  expect([!!question(), bench.store.read().turned]).toEqual([true, null]);
  await press(question()?.querySelector('.primary'));
  await typedIn(win, '42');
  const back = () => document.querySelector('[data-first] [data-back]');
  await press(back());
  expect(question()?.textContent).toContain('from ETH-PERP to BTC-PERP');
  await press(question()?.querySelector('[data-start]'));
  expect([orderIn(win), !!back()]).toEqual([['ETH-PERP', '42'], true]);
  await press(back());
  await press(question()?.querySelector('.primary'));
  expect([orderIn(win), back(), went]).toEqual([['BTC-PERP', '777'], null, ['desk ETH-PERP', 'desk BTC-PERP']]);
});

// Catches: a question where nothing is lost out of sight: nothing typed there, the order begun right here, or one that follows another group.
it('the main window goes on at once while no order in another window is at stake', async () => {
  account = deskWith('watchlist', { ticket2: box('ticket') });
  await opens();
  const win = await takeOut('ticket2'),
    at = (coin: string) => press(panel('list1').querySelector(`[data-coin=${coin}]`));
  await at('ETH');
  await typed('ticket1', '777');
  await at('SOL');
  expect(question()).toBeNull();
  await typedIn(win, '5');
  await act(async () => bench.store.link('@ticket2', 2, 'SOL-PERP'));
  await at('BTC');
  expect(question()).toBeNull();
  // What is begun in an order of another group stays where it is: nothing takes it along.
  expect(orderIn(win)[0]).toBe('SOL-PERP');
  expect(went).toEqual(['desk ETH-PERP', 'desk SOL-PERP', 'desk BTC-PERP']);
});

// Catches: Back on a second desk taking the order in the main window along without a word.
it('Back on a second desk asks before it takes the order along', async () => {
  account = deskWith('positions');
  await opens('own-1');
  const second = document.querySelector<HTMLElement>('[data-second]')!,
    first = document.querySelector<HTMLElement>('[data-first]')!,
    back = () => second.querySelector('[data-back]');
  await press(second.querySelector('[data-panel="list1"] [data-coin=ETH]'));
  await press(question()?.querySelector('.primary'));
  await typedIn(first, '42');
  went = [];
  await press(back());
  expect(second.contains(question())).toBe(true);
  expect(question()?.textContent).toContain('Back returns this desk to how it was, and the order with it.');
  await press(question()?.querySelector('[data-start]'));
  // The way back is still there: nothing was undone behind the question.
  expect([orderIn(first), !!back(), went]).toEqual([['ETH-PERP', '42'], true, []]);
  await press(back());
  // The order moves on in the main window: the question is about nothing any more, and so is no way back that would ask again for it.
  await press(first.querySelector('[data-panel="chart1"] [data-coin=SOL]'));
  expect(question()).toBeNull();
  await press(back());
  await press(question()?.querySelector('.primary'));
  expect([orderIn(first)[0], back()]).toEqual(['BTC-PERP', null]);
});

// Catches: an order begun on a second desk losing its market to the main window.
it('a press in the main window asks for an order begun on a second desk', async () => {
  account = deskWith('watchlist');
  await opens('own-1');
  const second = document.querySelector<HTMLElement>('[data-second]')!,
    first = document.querySelector<HTMLElement>('[data-first]')!;
  await typedIn(second, '777');
  await press(first.querySelector('[data-panel="list1"] [data-coin=ETH]'));
  expect(first.contains(question())).toBe(true);
  await press(question()?.querySelector('[data-start]'));
  expect([orderIn(second), orderIn(first)[0], went]).toEqual([['BTC-PERP', '777'], 'BTC-PERP', []]);
});

// Catches: a list whose menu offers no other group, so a look at another market takes the market, the size and the stop of a half-written order away.
it.each(['scanner', 'watchlist', 'relative', 'exposure', 'orders'])(
  'a %s aimed at a research group moves that group and leaves the order as it was typed, also after a reload',
  async (kind) => {
    account = deskWith(kind);
    await opens();
    const size = panel('ticket1').querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '37');
      size.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // It goes with the order until somebody says otherwise, and says so, because this desk has a second group.
    expect(mark('list1')?.getAttribute('aria-label')).toMatch(/^Sends a market to the order, BTC\./);

    await aim(menu('list1'), 'Group 2');
    // Aiming alone turns nothing: the group stays on what it showed.
    expect([shows('chart2'), shows('ticket1')]).toEqual(['SOL-PERP', 'BTC-PERP']);
    await press(panel('list1').querySelector('[data-coin=ETH]'));
    expect([shows('chart2'), shows('list1')]).toEqual(['ETH-PERP', 'ETH-PERP']);
    expect([shows('chart1'), shows('ticket1'), went]).toEqual(['BTC-PERP', 'BTC-PERP', []]);
    expect(panel('ticket1').querySelector('input')).toBe(size);
    expect(size.value).toBe('37');
    expect(mark('list1')?.getAttribute('aria-label')).toMatch(/^Sends a market to group 2, ETH\./);

    await act(async () => root!.unmount());
    await opens();
    expect([shows('chart2'), shows('list1'), shows('ticket1')]).toEqual(['ETH-PERP', 'ETH-PERP', 'BTC-PERP']);
    await press(panel('list1').querySelector('[data-coin=SOL]'));
    expect([shows('chart2'), shows('ticket1'), went]).toEqual(['SOL-PERP', 'BTC-PERP', []]);

    // And back to the order, from the mark this time. It names the order's own market, not the one of the group it stands in.
    await aim(mark('list1')!, 'Group 1');
    expect(offered.slice(0, 3)).toEqual(['With the order · BTC', 'SOL', 'New group']);
    await press(panel('list1').querySelector('[data-coin=ETH]'));
    expect([shows('ticket1'), shows('chart2'), went]).toEqual(['ETH-PERP', 'SOL-PERP', ['desk ETH-PERP']]);
  },
);

// Catches: aiming a list at the group of a chart in a window of its own put the order's market into that window.
it('aiming a list leaves the market of a group alone that stands only in another window, or only on another desk', async () => {
  account = deskWith('scanner');
  await opens();
  await act(async () => void bench.store.leave('chart2'));
  await aim(menu('list1'), 'Group 2');
  expect(bench.store.read().desks.links['2']).toBe('SOL-PERP');
  await act(async () => bench.store.undo());
  await act(async () => bench.store.link('list1', 1, 'BTC-PERP'));
  await act(async () => bench.store.close(['chart2'], 'Chart'));
  await act(async () => bench.store.link('list1', 2, 'BTC-PERP'));
  expect(bench.store.read().desks.links['2']).toBe('SOL-PERP');
});

// Catches: a press that seems to do nothing, because no panel here shows the group it went to.
it('says so when no panel here shows the group', async () => {
  account = deskWith('scanner', { chart2: box('chart') });
  await opens();
  await aim(menu('list1'), 'Group 4');
  expect(shows('list1')).toBe('BTC-PERP');
  await press(panel('list1').querySelector('[data-coin=ETH]'));
  expect(document.querySelector('.deskSaid')!.textContent).toContain('ETH went to group 4. No panel here shows that group yet.');
  // A chart that joins now shows what was picked.
  await aim(menu('chart2'), 'Group 4');
  expect(shows('chart2')).toBe('ETH-PERP');
});

// Catches: "Replace panel" on a chart that stands alone made a list whose every press goes nowhere.
it('a list that takes the place of a lone chart goes with the order, and one in a group stays there and shows it', async () => {
  account = deskWith('scanner', { chart1: box('chart', 0, 'SOL-PERP') });
  await opens();
  await act(async () => bench.store.become('chart1', 'watchlist'));
  await act(async () => bench.store.become('chart2', 'exposure'));
  expect(bench.store.read().desk.boxes['chart1']).toMatchObject({ kind: 'watchlist', link: 1, market: null });
  expect(mark('chart2')?.getAttribute('aria-label')).toMatch(/^Sends a market to group 2, SOL\./);
});

// Catches: a new mark in the heads of the ready desks, which nobody asked for.
it('a list says nothing in its head while no other group stands on the desk', () => {
  const said = (...links: [string, number][]): string[] => {
    const all = links.map(([kind, link]) => ({ kind, link })),
      on = marks(all);
    return all.filter(on).map((b) => b.kind);
  };
  expect(said(['chart', 1], ['ticket', 1], ['scanner', 1])).toEqual([]);
  expect(said(['chart', 1], ['chart', 0], ['watchlist', 1], ['orders', 1])).toEqual(['chart', 'chart']);
  expect(said(['chart', 1], ['chart', 2], ['watchlist', 1], ['history', 2])).toEqual(['chart', 'chart', 'watchlist']);
  expect(said(['chart', 1], ['watchlist', 3])).toEqual(['chart', 'watchlist']);
  expect(said(['chart', 1], ['history', 2], ['positions', 2], ['scanner', 1])).toEqual([]);
  expect(Object.keys(KINDS).filter((kind) => said(['chart', 1], ['chart', 2], [kind, 2]).at(-1) !== kind)).toEqual([
    'account',
    'positions',
    'history',
    'funding',
  ]);
});

// Catches: Alt W closing the ticket, Alt D copying it or Alt Left taking the cursor out of an order.
it('leaves the keyboard with the field and gives panel keys back after focus leaves', async () => {
  account = deskWith('watchlist');
  await opens();
  const ticket = panel('ticket1'),
    size = ticket.querySelector('input')!,
    desk = bench.store.read().desk;
  size.value = '123';
  const editor = document.createElement('div');
  editor.setAttribute('contenteditable', '');
  editor.tabIndex = 0;
  ticket.append(document.createElement('textarea'), document.createElement('select'), editor);
  const key = (code: string, init: KeyboardEventInit = { altKey: true }, graph = false) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key: code.replace('Key', ''), ...init });
    event.getModifierState = (name) => graph && name === 'AltGraph';
    return document.activeElement!.dispatchEvent(event);
  };
  const platform = vi.spyOn(navigator, 'platform', 'get');
  for (const field of ticket.querySelectorAll<HTMLElement>('input, textarea, select, [contenteditable]')) {
    field.focus();
    for (const code of ['KeyW', 'KeyD', 'ArrowDown', 'Backspace', 'Enter', 'Digit1', 'BracketRight']) expect(key(code), code).toBe(true);
    for (const arrow of ['ArrowLeft', 'ArrowRight']) {
      platform.mockReturnValue('Linux');
      expect(key(arrow)).toBe(false);
      expect(key(arrow, { altKey: true }, true)).toBe(true);
      expect(key(arrow, { altKey: true, isComposing: true })).toBe(true);
      platform.mockReturnValue('MacIntel');
      expect(key(arrow)).toBe(true);
    }
    expect(key('KeyZ', { ctrlKey: true })).toBe(true);
    expect(key('KeyZ', { metaKey: true, shiftKey: true })).toBe(true);
    expect(document.activeElement).toBe(field);
  }
  expect(size.value).toBe('123');
  ticket.querySelector('button')!.focus();
  expect(key('KeyW', { altKey: true, isComposing: true })).toBe(true);
  expect(key('KeyW', { altKey: true }, true)).toBe(true);
  expect(bench.store.read().desk).toBe(desk);
  await act(async () => {
    expect(key('Enter')).toBe(false);
  });
  expect(bench.store.read().full).toBe('ticket1');
});

// Catches: "Undo Alt Z" on screen after an action from Search, and nothing happening, because the cursor is back in Size.
it('takes the last change back with Alt Z from an amount, where the cursor stays, and leaves words alone', async () => {
  account = deskWith('watchlist');
  await opens();
  const { store } = bench,
    market = () => store.read().desk.boxes['chart2']!.market,
    earlier = market(),
    size = panel('ticket1').querySelector('input')!,
    words = document.createElement('input');
  panel('ticket1').append(words);
  const press = (init: KeyboardEventInit = {}, graph = false) =>
    act(async () => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, altKey: true, key: 'Ω', code: 'KeyZ', ...init });
      e.getModifierState = (name) => graph && name === 'AltGraph';
      document.activeElement!.dispatchEvent(e);
    });
  await act(async () => store.research('BTC leaders', [{ panel: 'chart2', id: 'LINK-PERP', chart: {} }]));
  // As every amount on the desk (`look/Field.tsx`).
  size.setAttribute('inputmode', 'decimal');
  words.focus();
  await press();
  expect(market()).toBe('LINK-PERP');
  size.focus();
  await press({ isComposing: true });
  await press({}, true);
  expect(market()).toBe('LINK-PERP');
  await press();
  expect([market(), document.activeElement]).toEqual([earlier, size]);
  await press({ shiftKey: true });
  expect(market()).toBe('LINK-PERP');
});

// Catches: undoing a drawing also undoing the last layout change before the chart even sees the key.
it('lets the chart take Undo and Redo before falling back to the layout', async () => {
  account = deskWith('watchlist');
  await opens();
  const canvas = document.createElement('canvas');
  panel('chart1').append(canvas);
  canvas.tabIndex = 0;
  canvas.focus();
  const undo = vi.spyOn(bench.store, 'undo'),
    redo = vi.spyOn(bench.store, 'redo');
  const press = (init: KeyboardEventInit) =>
    canvas.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'z',
        code: 'KeyZ',
        ...init,
      }),
    );
  const draw = (e: KeyboardEvent) => e.preventDefault();
  canvas.addEventListener('keydown', draw);
  expect(press({ ctrlKey: true })).toBe(false);
  expect(press({ metaKey: true, shiftKey: true })).toBe(false);
  expect(undo).not.toHaveBeenCalled();
  expect(redo).not.toHaveBeenCalled();
  canvas.removeEventListener('keydown', draw);
  await act(async () => {
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ metaKey: true, shiftKey: true })).toBe(false);
  });
  expect(undo).toHaveBeenCalledTimes(1);
  expect(redo).toHaveBeenCalledTimes(1);
});
