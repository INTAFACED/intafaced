// @vitest-environment happy-dom
/** Where a press in a list goes. The boxes, their menus and what is kept are the real ones; what stands in them is only a name to press. TEST figures. */
import '../no-owner-stacks.testkit.ts';
import { act, useContext, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { Engine, Shell } from '../core.tsx';
import { FrameContext } from '../parts';
import { Bench, BenchContext, Desk, useBench } from './Boxes.tsx';
import type { Box } from './desks.ts';
import { KINDS, marks } from './kinds.ts';

vi.mock('../parts/index', async () => {
  const { KINDS } = await import('./kinds.ts');
  const { Linked } = await import('../parts/linked.tsx');
  /** Like the real one: another market is another form. */
  const Form = (): JSX.Element => {
    const [size, type] = useState('');
    return <input aria-label="Size" value={size} onChange={(e) => type(e.target.value)} />;
  };
  const View = ({ id, market, show }: { id: string; market: string; show: (m: string) => void }): JSX.Element => {
    const frame = useContext(FrameContext);
    return (
      <Linked market={market} show={show}>
        <section className="panel" data-panel={id} data-shows={market}>
          {frame?.mark}
          {frame?.menu}
          {id.startsWith('ticket') && <Form key={market} />}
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
      .map(([kind, one]) => ({ kind, ...one, first: undefined, view: View })),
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

let root: Root | undefined,
  bench: ReturnType<typeof useBench>,
  went: string[] = [];
const Hold = (): null => {
  bench = useBench();
  return null;
};
function ScanWindow(): JSX.Element {
  const main = useBench(),
    [scan] = useState(() => main.second('scan'));
  return (
    <BenchContext.Provider value={scan}>
      <div data-second>
        <Desk />
      </div>
    </BenchContext.Provider>
  );
}
function Page({ plug, scan }: { plug: Plug; scan: boolean }): JSX.Element {
  const [market, turn] = useState('BTC-PERP');
  const go = (page: string, id?: string): void => {
    went.push(`${page} ${id}`);
    if (id) turn(id);
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={{ page: 'desk', market, popup() {}, go, tell() {} } as never}>
        <Bench>
          <Hold />
          <Desk />
          {scan && <ScanWindow />}
        </Bench>
      </Shell.Provider>
    </Engine.Provider>
  );
}
const opens = async (scan = false): Promise<void> => {
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  await act(async () => root!.render(<Page plug={plugOf()} scan={scan} />));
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

// Catches: a separate Scan desk with no group marks silently moving a prepared order in the first window.
it('names the shared order in a fresh Scan window and waits for an explicit switch', async () => {
  await opens(true);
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
  const question = () => document.querySelector('[data-second] dialog[open]');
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
  await opens(true);
  await press(document.querySelector('[data-second] [data-panel="scanner1"] [data-coin=ETH]'));
  expect(document.querySelector('dialog[open]')).toBeTruthy();
  await press(panel('chart1').querySelector('[data-coin=SOL]'));
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(went).toEqual(['desk SOL-PERP']);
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
