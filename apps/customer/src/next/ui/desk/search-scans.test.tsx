// @vitest-environment happy-dom
/** A saved scan opened from the desk's Search. The desk, its boxes, Search, the reader of orders and what is kept are the real ones. TEST figures. */
import './no-owner-stacks.testkit.ts';
import { act, useState, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { keeper } from '../../live/kept';
import { createSay, type SayDeps } from '../../live/say/index.ts';
import type { Account, Known, Live, Market, Plug, Preview, Quote, Who } from '../../plug';
import { Bench, Desk, useBench } from './boxes/Boxes';
import { DeskBar } from './boxes/DeskBar';
import * as desks from './boxes/desks';
import { WHY } from './boxes/why';
import { KINDS } from './boxes/kinds';
import { searchChart } from './chart-focus';
import { Commands, useDeskReader } from './Commands';
import { Engine, Shell } from './core';
import { useWatchSession, type WatchSession } from './parts/watch-session';
import { chartSettings, settingsHere } from './parts/scan-charts';
import { settled, STARTS, useScans, type Scan, type ScannerChosen } from './parts/scans';

let loading = false;
let ready: () => void;
vi.mock('./parts/index', async () => {
  const { KINDS } = await import('./boxes/kinds.ts');
  /** Like the real one: another market is another form. */
  const Form = (): JSX.Element => {
    const [size, type] = useState('');
    return <input aria-label="Size" value={size} onChange={(e) => type(e.target.value)} />;
  };
  function Scanner() {
    const [waiting, wait] = useState(loading);
    ready = () => wait(false);
    return waiting ? <div className="later" /> : <button className="scanFace">Scans</button>;
  }
  const View = ({ id, market, chosen }: { id: string; market: string; chosen: ScannerChosen | undefined }): JSX.Element => (
    <section data-panel={id} data-shows={market} data-scan={chosen?.scan} data-asks={JSON.stringify(chosen?.when)}>
      {id.startsWith('ticket') ? <Form key={market} /> : id.startsWith('scanner') && loading ? <Scanner /> : <button>{id}</button>}
    </section>
  );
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
const markets = live(
  ['BTC', 'ETH', 'SOL', 'LINK'].map((coin) =>
    partial<Market>({
      id: `${coin}-PERP`,
      base: coin,
      name: null,
      quote: 'USDC',
      open: true,
      closed: null,
      kind: 'perp',
      group: 'crypto',
      maxLeverage: 20,
      sizeStep: '0.001',
      priceStep: () => '0.01',
      minValue: '10',
    }),
  ),
);
const quotes = live(
  Object.fromEntries(
    markets.read().is === 'known'
      ? ['BTC', 'ETH', 'SOL', 'LINK'].map((c) => [`${c}-PERP`, partial<Quote>({ mark: '100', volume24h: '9000' })])
      : [],
  ),
);
/** Who is signed in on this page. */
let user = 'ann';
const changed = new Set<() => void>(),
  scope = { read: () => user, watch: (f: () => void) => (changed.add(f), () => void changed.delete(f)) };
const people = Object.fromEntries(['ann', 'bob'].map((name) => [name, live<Who>({ as: 'person', name, blocked: null }).read()]));
const switchTo = (next: string) =>
  act(async () => {
    user = next;
    for (const f of Array.from(changed)) f();
  });
const plugOf = (): Plug =>
  partial<Plug>({
    mode: 'test',
    who: { read: () => people[user]!, watch: scope.watch },
    markets,
    quotes,
    quote: () => live(partial<Quote>({ mark: '100' })),
    book: () => live({ bids: [], asks: [] }),
    watchlist: { ...live([]), set: () => {} },
    account: live(partial<Account>({ equity: '10000', free: '10000' })),
    positions: live([]),
    orders: live([]),
    dangers: live([]),
    holdings: live([]),
    trades: live([]),
    holds: live([]),
    events: live([]),
    candles: () => ({ ...live([]), older: async () => false }),
    preview: () => partial<Preview>({ price: '100', problems: [] }),
    say: createSay({
      markets,
      quotes,
      account: live({ equity: '10000', free: '10000' }),
      positions: live([]),
      orders: live([]),
      holdings: live([]),
      watchlist: live([]),
      setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
      lastRisk: () => null,
    } as SayDeps),
    kept: keeper(scope) as never,
  });

let plug: Plug,
  root: Root | undefined,
  bench: ReturnType<typeof useBench>,
  told: string[] = [],
  went: string[] = [],
  look: (text: string | null) => void = () => {};
/** The scans as the panels of this page know them. */
let known: readonly Scan[] = [];
const Hold = (): null => ((bench = useBench()), (known = useScans().scans), null);
// As on the desk, the reader belongs to the account and outlives the open window.
function Search({ text }: { text: string | null }) {
  const reader = useDeskReader(),
    { alerts, observer } = useWatchSession();
  return (
    <>
      {observer}
      {text !== null && <Opened initial={text} alerts={alerts} {...reader} />}
    </>
  );
}
function Opened(props: { initial: string; alerts: WatchSession } & ReturnType<typeof useDeskReader>) {
  const [chart] = useState(searchChart);
  return <Commands {...props} chart={chart} />;
}
function Page({ plug }: { plug: Plug }): JSX.Element {
  const [market, turn] = useState('BTC-PERP'),
    [text, open] = useState<string | null>(null);
  look = open;
  const go = (page: string, id?: string): void => {
    went.push(`${page} ${id}`);
    if (id) turn(id);
  };
  const shell = {
    page: 'desk',
    market,
    popup: (next: unknown) => next === null && open(null),
    go,
    review: () => went.push('review'),
    tell: (words: string) => told.push(words),
  };
  return (
    <Engine.Provider value={plug}>
      <Shell.Provider value={shell as never}>
        <Bench>
          <Hold />
          <DeskBar />
          <Desk />
          <Search key={user} text={text} />
        </Bench>
      </Shell.Provider>
    </Engine.Provider>
  );
}
const KEY = (who: string) => `intafaced.next.${who}.desk:scans`;
const save = (who: string, ...all: Scan[]) => localStorage.setItem(KEY(who), JSON.stringify(all));
const scan = (id: string, name: string, set: ScannerChosen = {}): Scan => ({ id, name, set: settled(set) });
const breakout = STARTS[0].set;

const panels = (kind: string) => [...document.querySelectorAll<HTMLElement>(`[data-panel^="${kind}"]`)];
const rows = () => [...document.querySelectorAll<HTMLElement>('[role=option]')];
const said = () =>
  rows().map((r) => r.querySelector('.k-title')?.textContent + (r.querySelector('.k-end')?.textContent === 'Scan' ? ' [scan]' : ''));
const field = () => document.querySelector<HTMLInputElement>('input[role=combobox]')!;
const asks = (text: string) => act(async () => look(text));
/** A frame for the desk to put the cursor into the panel. */
const settle = () => act(async () => void (await new Promise(requestAnimationFrame)));
const enter = async () => {
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
  await settle();
};

beforeEach(async () => {
  vi.stubGlobal('reportError', (e: unknown) => {
    throw e;
  });
  loading = false;
  localStorage.clear();
  [user, told, went] = ['ann', [], []];
  Object.defineProperty(HTMLElement.prototype, 'hidePopover', { value() {}, configurable: true });
  HTMLElement.prototype.scrollIntoView ??= () => {};
  vi.spyOn(window, 'matchMedia').mockImplementation(() =>
    partial<MediaQueryList>({ matches: true, addEventListener() {}, removeEventListener() {} }),
  );
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2400);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(1200);
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
  plug = plugOf();
  await act(async () => root!.render(<Page plug={plug} />));
});
afterEach(async () => {
  await act(async () => root!.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// Catches Search walking the whole desk and rebuilding the indicator commands for each letter of a ticker.
it('keeps the desk commands while typing a price query and still reads newly saved scans', async () => {
  await asks('');
  const walk = vi.spyOn(desks, 'charts'),
    kept = vi.spyOn(plug, 'kept');
  for (const text of ['e', 'et', 'eth']) {
    if (text === 'eth') save('ann', scan('1', 'ETH'));
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  }
  expect(document.querySelector('.pricecard strong')?.textContent).toContain('100');
  expect(said()).toContain('ETH [scan]');
  expect(walk.mock.calls).toHaveLength(0);
  expect(kept.mock.calls.filter(([name]) => name === 'desk:scans')).toHaveLength(0);
});

// Catches: the new panel has the focus ring but the keyboard stays on the previous chart while Scanner loads.
it.each([false, true])('a Scanner still loading takes focus and respects a later move away (%s)', async (move) => {
  loading = true;
  const chart = panels('chart')[0]!.querySelector('button')!;
  chart.focus();
  await asks('add scanner');
  await enter();
  const panel = document.querySelector<HTMLElement>('[data-here]')!;
  expect(panel.querySelector('.later')).toBeTruthy();
  expect(document.activeElement === panel).toBe(true);
  if (move) chart.focus();
  await act(async () => ready());
  await settle();
  expect(document.activeElement === (move ? chart : panel.querySelector('.scanFace'))).toBe(true);
  // Alt+Enter must expand the panel reached by Tab, even if Scanner finished loading since.
  const target = document.activeElement!.closest<HTMLElement>('[data-box]')!;
  await act(async () => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', altKey: true, bubbles: true, cancelable: true });
    event.getModifierState = () => false;
    document.activeElement!.dispatchEvent(event);
  });
  expect(bench.store.read().full).toBe(target.dataset.box);
  expect(target.hasAttribute('data-here')).toBe(true);
});

// Catches: "Closest to that… My wallet" for the plainest question of the morning.
it.each([
  ['coins up more than 5% today', [{ of: 'day', way: 'above', than: 5 }]],
  [
    'down at least 3% and rsi below 30',
    [
      { of: 'rsi', way: 'below', than: 30 },
      { of: 'day', way: 'most', than: -3 },
    ],
  ],
])('opens the scanner on "%s"', async (text, when) => {
  await asks(text);
  await enter();
  const asked = JSON.parse(panels('scanner')[0]!.dataset['asks']!) as { of: string }[];
  expect(asked).toHaveLength(when.length);
  expect(asked).toEqual(expect.arrayContaining(when));
});
// Catches: a scan opened from Search that takes the market, the size or the group of a half-written order away, or leaves the cursor in the order's field.
it('opens by key and by press, with the cursor in the scanner and the order as it was typed', async () => {
  save('ann', scan('1', 'Morning Breakouts', breakout), scan('2', 'Top 10 longs', { sort: 'funding' }));
  const size = panels('ticket')[0]!.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '37');
    size.dispatchEvent(new Event('input', { bubbles: true }));
    size.focus();
  });
  const links = bench.store.read().desks.links,
    still = () => {
      expect([size.isConnected, size.value, panels('ticket')[0]!.dataset['shows'], went]).toEqual([true, '37', 'BTC-PERP', []]);
      expect(bench.store.read().desks.links).toEqual(links);
    };
  await asks('morning');
  expect(said()[0]).toBe('Morning Breakouts [scan]');
  await enter();
  const [panel] = panels('scanner');
  expect(panels('scanner')).toHaveLength(1);
  expect(panel!.dataset['scan']).toBe('1');
  expect(field()).toBeNull();
  expect(panel!.contains(document.activeElement)).toBe(true);
  still();

  // Its name reads like an order without a market. It is no order.
  await asks('top 10 longs');
  await act(async () => rows()[0]!.click());
  await settle();
  expect(panels('scanner').map((one) => one.dataset['scan'])).toEqual(['2']);
  expect(panels('scanner')[0]!.contains(document.activeElement)).toBe(true);
  still();
});

// Catches: Enter on a coin's name or on an order that opens a scan called the same, or a scan of that name that Search never shows.
it('a scan called like a coin or an order comes after it, and stands alone when it is asked for as a scan', async () => {
  save('ann', scan('1', 'BTC'), scan('2', 'Long ETH $500'), scan('3', 'BTC and ETH'), scan('4', 'Funding'), scan('5', 'Desks'));
  for (const name of ['BTC', 'Long ETH $500', 'BTC and ETH', 'Desks']) {
    await asks(name.toLowerCase());
    expect(said()[0], name).not.toContain('[scan]');
    expect(said(), name).toContain(`${name} [scan]`);
    await asks(`scan ${name.toLowerCase()}`);
    expect(said()[0], name).toBe(`${name} [scan]`);
    expect(
      said().every((one) => one.endsWith('[scan]')),
      name,
    ).toBe(true);
  }
  // More of them than one part of the list holds: none is left out without a word.
  save('ann', ...Array.from({ length: 12 }, (_, i) => scan(`${i}`, `Scan ${i}`)));
  await asks('my scans');
  expect(said()).toHaveLength(12);
});

// Catches: two scans of one name that look the same, so that a person opens the wrong conditions.
it('two scans of one name say first what tells them apart', async () => {
  const other = { ...breakout, when: breakout.when.map((one) => (one.of === 'range' ? { ...one, than: 75 } : one)) };
  save('ann', scan('1', 'Morning', breakout), scan('2', 'morning', other), scan('3', 'Morning', breakout));
  await asks('scan morning');
  const notes = rows().map((r) => r.querySelector('.k-note')!.textContent!);
  expect(notes).toHaveLength(2);
  expect(notes.map((one) => one.split(' · ')[0])).toEqual(['24h range ≥90%', '24h range ≥75%']);
  await act(async () => rows()[1]!.click());
  expect(panels('scanner')[0]!.dataset['asks']).toContain('"than":75');
  // Another tab saved them after this page had read its scans, and the scanner's own list has to know the one that is open now.
  expect(known.map((one) => one.id)).toContain('2');
});

// Catches: the scans of whoever was signed in before, shown or opened for the next person on this page.
it('after another person signs in, nothing of the one before is shown or opened', async () => {
  save('ann', scan('1', 'Anns secret'));
  save('bob', scan('9', 'Bobs own'));
  await asks('anns');
  expect(said()).toEqual(['Anns secret [scan]']);
  await switchTo('bob');
  expect(
    rows()
      .map((r) => r.textContent)
      .join(),
  ).not.toContain('Anns');
  await enter();
  expect(panels('scanner').filter((one) => one.dataset['scan'])).toEqual([]);
  await act(async () => look(null));
  await asks('scan');
  expect(said()).toContain('Bobs own [scan]');
  expect(document.body.textContent).not.toContain('Anns');
});

// Catches: a scan that another tab removed or changed since Search drew it, opened with what it was.
it('a scan that another tab removed or changed isn’t opened as it was', async () => {
  save('ann', scan('1', 'Morning', breakout));
  await asks('morning');
  save('ann', scan('1', 'Morning', { ...breakout, when: [] }));
  await enter();
  expect(panels('scanner').some((one) => one.dataset['scan'])).toBe(false);
  expect(document.querySelector('.commandFoot [role=status]')!.textContent).toContain('just changed');
  save('ann');
  await enter();
  expect(panels('scanner').some((one) => one.dataset['scan'])).toBe(false);
  expect(document.querySelector('.commandFoot [role=status]')!.textContent).toContain('isn’t there any more');
});

// Catches: asking to link panels selecting LINK, or asking for an unspecified widget adding an arbitrary box.
it('keeps panel help separate from markets and adds only the requested panel', async () => {
  const add = vi.spyOn(document.querySelector<HTMLButtonElement>('[data-add]')!, 'click'),
    desk = bench.store.read().desk,
    size = panels('ticket')[0]!.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '123');
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
  for (const text of ['widget', 'add widget', 'panel', 'add a panel']) {
    await asks(text);
    expect(said()[0], text).toBe('Add a panel');
  }
  await enter();
  await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
  for (const text of ['link panels', 'link widgets']) {
    await asks(text);
    expect(said()[0], text).toBe('Link panels');
    expect(rows()[0]?.textContent).toContain('same group number');
    await enter();
    expect(told.at(-1)).toContain('Group 1');
  }
  expect(bench.store.read().desk).toBe(desk);
  for (const coin of ['BTC', 'LINK']) {
    await asks(coin.toLowerCase());
    expect(rows()[0]?.dataset['is']).toBe('market');
    expect(said()[0]).toContain(coin);
    if (coin === 'LINK') expect(said()).toContain('Link panels');
  }
  await asks('add depth');
  expect(said()[0]).toBe('Add Depth');
  await enter();
  expect(panels('depth')).toHaveLength(1);
  expect([size.isConnected, size.value, panels('ticket')[0]!.dataset['shows']]).toEqual([true, '123', 'BTC-PERP']);
  expect(went).toEqual([]);
  expect(Object.keys(WHY).sort()).toEqual(Object.keys(KINDS).sort());
  for (const note of Object.values(WHY)) expect(note.trim()).not.toBe('');
});

// Catches: the selected row or input forces desk layout before the chart preview can be placed. A focus check after opening misses both calls.
it('waits for the native window before focusing Search and scrolling its selected row', async () => {
  save('ann', scan('1', 'Morning Breakouts', breakout), scan('2', 'Morning Volume'));
  const early: string[] = [];
  const focus = HTMLElement.prototype.focus;
  const focusing = vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
    if (this.closest('dialog:not([open])')) early.push('focus');
    focus.call(this, options);
  });
  const scrolling = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
    if (this.closest('dialog:not([open])')) early.push('scroll');
  });
  try {
    await asks('morning');
    expect(early).toEqual([]);
    expect(document.activeElement).toBe(field());
    expect(rows().length).toBeGreaterThan(1);
    scrolling.mockClear();
    await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
    expect(scrolling.mock.instances).toContain(document.querySelector('[role=option][aria-selected=true]'));
    expect(document.activeElement).toBe(field());
    await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close search"]')!.click());
    expect(field()).toBeNull();
    await asks('');
    expect(document.activeElement).toBe(field());
    expect([field().value, field().selectionStart, field().selectionEnd]).toEqual(['morning', 0, 7]);
    expect(early).toEqual([]);
  } finally {
    focusing.mockRestore();
    scrolling.mockRestore();
  }
});

// Catches: the words and the highlighted row come back, but the list shows its top, so Enter runs a row nobody can see.
it('shows the row that Enter runs when Search opens again', async () => {
  save('ann', scan('1', 'Morning Breakouts', breakout), scan('2', 'Morning Volume'));
  const shown: (string | null)[] = [];
  const chosen = () => document.querySelector<HTMLElement>('[role=option][aria-selected=true]');
  await asks('morning');
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })));
  const { id, textContent } = chosen()!;
  expect(id).not.toBe(rows()[0]!.id);
  await act(async () => document.querySelector<HTMLButtonElement>('button[aria-label="Close search"]')!.click());
  // As in a browser, a scroll inside a closed dialog does nothing.
  const scrolling = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (this: HTMLElement) {
    if (!this.closest('dialog:not([open])')) shown.push(this.textContent);
  });
  try {
    await asks('');
    expect(field().value).toBe('morning');
    expect(chosen()?.textContent).toBe(textContent);
    expect(shown.at(-1)).toBe(textContent);
  } finally {
    scrolling.mockRestore();
  }
});

const templates = [
  { step: '45m', studies: [{ id: 'ema', key: 'ema21', p: [21], ink: 'sky' as const }] },
  { step: '4h', studies: [{ id: 'rsi', key: 'rsi14', p: [14] }] },
];
const research = { ...scan('r', 'Morning Breakouts', { floor: 0, sort: 'volume' }), charts: templates };
const ranked = (eth: string, sol: string) => ({
  'ETH-PERP': partial<Quote>({ mark: '100', volume24h: eth }),
  'SOL-PERP': partial<Quote>({ mark: '150', volume24h: sol }),
});
async function prepareCharts() {
  await act(async () => bench.store.open('scan'));
  const ids = bench.store.beside();
  expect(ids.length).toBeGreaterThanOrEqual(2);
  await act(async () => bench.store.set1(ids[0]!, { chosen: { step: '1m' } }, 'Time'));
  save('ann', research);
  return ids;
}

async function selectETH() {
  const [id] = await prepareCharts();
  const { store } = bench;
  await act(async () => store.set1(id!, { market: 'ETH-PERP', link: 0 }, 'ETH'));
  const before = store.read().desk.boxes;
  const panel = panels('chart').find((el) => el.dataset['panel'] === id)!;
  panel.closest('#root')!.classList.add('summit');
  panel.classList.add('chart');
  panel.dataset['market'] = panel.dataset['shows']!;
  panel.querySelector('button')!.focus();
  expect(searchChart()).toEqual({ id, market: 'ETH-PERP' });
  return { id: id!, store, before };
}

// Catches: using the main ticket's listing for an alert while the selected chart has the keyboard.
it('previews an alert for the selected chart unless another market is named', async () => {
  type Daily = NonNullable<Plug['daily']>;
  const preview = vi.fn(() => ({ way: 'up' as const, away: null, problem: null }));
  const daily = partial<Daily>({
    alerts: partial<Daily['alerts']>({
      ...live({ list: [], watched: 'always' as const, room: null }),
      ways: partial<Daily['alerts']['ways']>(live([])),
      look: preview,
    }),
    assets: live([]),
    lists: partial<Daily['lists']>(live([])),
    inbox: partial<Daily['inbox']>(live({ list: [], unread: 0 })),
    asset: () => ({ read: () => ({ is: 'loading' }), watch: () => () => undefined }),
    find: () => [],
  });
  Object.assign(plug, { daily });
  await selectETH();
  await asks('alert 1800');
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ market: 'ETH-PERP', price: '1800' }));
  await asks('alert BTC-PERP 60000');
  expect(preview).toHaveBeenLastCalledWith(expect.objectContaining({ market: 'BTC-PERP', price: '60000' }));
  expect(went).toEqual([]);
});

// Catches: a study landing on the first chart while a second chart has the keyboard.
it('uses the selected chart for Search and leaves the ticket market and first chart alone', async () => {
  const { id, store, before } = await selectETH();
  await asks('macd');
  expect(rows()[0]?.textContent).toContain('ETH-PERP');
  await enter();
  expect(store.read().desk.boxes[id!]!.chosen).toMatchObject({ studies: [expect.objectContaining({ id: 'macd' })] });
  expect(store.read().desk.boxes['chart1']).toEqual(before['chart1']);
  expect(panels('ticket')[0]!.dataset['shows']).toBe('BTC-PERP');
  expect(went).toEqual([]);
  await act(async () => store.undo());
  expect(store.read().desk.boxes[id!]).toEqual(before[id!]);
});

// Catches a scan saved before its first independent chart disappearing from Search or replacing the ticket.
it('previews a scan without a template on the charts now set to Alone, without saving those settings', async () => {
  const plain = scan('early', 'Morning Breakouts', { floor: 0, sort: 'volume' });
  save('ann', plain);
  const { store } = bench;
  const before = store.read().desk;
  expect(store.beside()).toEqual([]);
  await asks('morning breakouts charts');
  expect(rows()[0]?.textContent).toContain('Alone');
  await enter();
  expect(store.read().desk).toBe(before);
  await act(async () => look(null));

  await act(async () => store.open('scan'));
  const [first, second] = store.beside();
  await act(async () => store.set1(first!, { chosen: templates[0] }, 'Study'));
  await act(async () => store.set1(second!, { chosen: templates[1] }, 'Study'));
  vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  const size = panels('ticket')[0]!.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '37');
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const saved = localStorage.getItem(KEY('ann')),
    original = store.read();
  await asks('scan Morning Breakouts');
  expect(said()).toEqual(['Morning Breakouts [scan]']);
  await asks('scan Morning Breakouts charts');
  expect(rows()[0]?.textContent).toMatch(/Chart 2 → ETH 45m EMA 21 .*Chart 3 → SOL 4h RSI 14/);
  expect(store.read().desk).toBe(original.desk);
  await enter();
  expect(store.read().desk.boxes[first!]).toMatchObject({ market: 'ETH-PERP', chosen: templates[0] });
  expect(store.read().desk.boxes[second!]).toMatchObject({ market: 'SOL-PERP', chosen: templates[1] });
  expect(store.read().desks.links).toEqual(original.desks.links);
  expect([size.isConnected, size.value, panels('ticket')[0]!.dataset['shows'], went]).toEqual([true, '37', 'BTC-PERP', []]);
  expect(localStorage.getItem(KEY('ann'))).toBe(saved);
  await act(async () => store.undo());
  expect(store.read().desks).toEqual(original.desks);
});

const scanAction = async (words: string) => {
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })));
  const action = [...document.querySelectorAll<HTMLElement>('.inkmenu .k-act')].find((e) => e.textContent?.includes(words));
  expect(action).toBeDefined();
  await act(async () => action!.click());
};

// A generated action must not take Enter from a scan whose own name ends in “charts”.
it('keeps a literal scan name first and opens only the selected twin’s chart preview from Actions', async () => {
  await prepareCharts();
  const plain = scan('early', research.name, { floor: 0, sort: 'volume' });
  save('ann', plain, research, scan('literal', research.name + ' charts'));
  vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  await asks('scan Morning Breakouts');
  const before = bench.store.read().desk;
  expect(rows()[0]?.textContent).toContain('Current chart settings');
  expect(rows()[1]?.textContent).toContain('Saved chart settings');
  await scanAction('Check matches for charts');
  expect(document.querySelector('[role=option][aria-selected=true]')?.textContent).toContain('ETH 1m');
  expect(rows().some((r) => r.textContent?.includes('ETH 45m EMA 21'))).toBe(true);
  expect(bench.store.read().desk).toBe(before);
  await act(async () => look(null));
  save('ann', plain, scan('literal', research.name + ' charts'));
  await asks('scan Morning Breakouts charts');
  expect(rows()).toHaveLength(2);
  await enter();
  expect(panels('scanner')[0]?.dataset['scan']).toBe('literal');
  expect(went).toEqual([]);
});

// Catches reusing an interval that changed behind the preview or silently accepting a broken saved template.
it('rechecks the selected scan and independent settings and refuses an explicit broken template', async () => {
  const [first] = await prepareCharts();
  const plain = scan('early', research.name, { floor: 0, sort: 'volume' });
  save('ann', plain);
  vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  const { store } = bench;
  await asks('morning breakouts charts');
  expect(rows()[0]?.textContent).toContain('ETH 1m');
  await act(async () => store.set1(first!, { chosen: templates[1] }, 'Study'));
  const changed = store.read().desk;
  await enter();
  expect(store.read().desk).toBe(changed);
  await act(async () => look(null));
  await asks('morning breakouts charts');
  expect(rows()[0]?.textContent).toContain('ETH 4h RSI 14');
  save('ann', { ...plain, charts: [{ step: '0h', studies: [] }] });
  await enter();
  expect(store.read().desk).toBe(changed);
  await act(async () => look(null));
  await asks('scan Morning Breakouts');
  expect(rows()[0]?.textContent).toContain('Unsupported scan rule (chart settings)');
  expect(went).toEqual([]);
});

// Catches: reusing yesterday's symbols, crossing the ticket's group, or writing research over the original layout.
it('re-runs a named scan into independent charts with the saved times and studies, and undoes the whole look', async () => {
  const ids = await prepareCharts();
  const read = vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  const { store } = bench,
    before = store.read(),
    key = 'intafaced.next.ann.desk:boxes',
    saved = localStorage.getItem(key);
  expect(saved).toBeTruthy();
  const size = panels('ticket')[0]!.querySelector('input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '37');
    size.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await asks('scan Morning Breakouts');
  expect(said()[0]).toBe('Morning Breakouts [scan]');
  expect(said()).toContain('Morning Breakouts charts [scan]');
  await asks('scan Morning Breakouts charts');
  expect(rows()[0]?.textContent).toContain('ETH 45m EMA 21');
  expect(rows()[0]?.textContent).toMatch(/Chart 2 → ETH .*Chart 3 → SOL /);
  await enter();
  const check = (markets: string[]) => {
    const now = store.read();
    ids.slice(0, 2).forEach((id, i) => expect(now.desk.boxes[id]).toMatchObject({ link: 0, market: markets[i], chosen: templates[i] }));
    expect(now.desk.boxes['chart1']).toEqual(before.desk.boxes['chart1']);
    expect(now.desks.links).toEqual(before.desks.links);
    expect([size.isConnected, size.value, panels('ticket')[0]!.dataset['shows'], went]).toEqual([true, '37', 'BTC-PERP', []]);
    expect(localStorage.getItem(key)).toBe(saved);
  };
  check(['ETH-PERP', 'SOL-PERP']);
  read.mockReturnValue({ is: 'known', value: ranked('20', '80'), at: Date.now() });
  await asks('morning breakouts charts');
  expect(said()[0]).toBe('Morning Breakouts charts [scan]');
  await act(async () => rows()[0]!.click());
  check(['SOL-PERP', 'ETH-PERP']);
  await act(async () => store.undo());
  check(['ETH-PERP', 'SOL-PERP']);
  await act(async () => store.undo());
  expect(store.read().desks).toEqual(before.desks);
});

const repeatSearch = () =>
  act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: '.', ctrlKey: true, bubbles: true, cancelable: true })));

// Catches repeating the opposite action because the same menu slot now says Stop.
it('never turns a watch off by repeating the action that started it', async () => {
  save('ann', scan('1', 'Morning Breakouts', breakout));
  await asks('scan Morning Breakouts');
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true })));
  expect(told.at(-1)).toContain('Watching Morning Breakouts');
  await asks('watch morning breakouts');
  expect(said().join(' ')).not.toMatch(/again:.*stop watching/i);
  await repeatSearch();
  expect(told.at(-1)).toContain('Watching Morning Breakouts');
  await asks('my scans');
  expect(rows()[0]?.textContent).toContain('Watching on this desk');
  expect(went).toEqual([]);
});

// Catches replacing the first chart with a different leader before the trader has seen the new ranking.
it('repeats a scan into a fresh preview and only moves its charts on Enter', async () => {
  const [first] = await prepareCharts();
  const read = vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  await asks('scan Morning Breakouts charts');
  await enter();
  const market = () => bench.store.read().desk.boxes[first!]?.market;
  expect(market()).toBe('ETH-PERP');
  read.mockReturnValue({ is: 'known', value: ranked('20', '80'), at: Date.now() });
  await asks('');
  await repeatSearch();
  expect(market()).toBe('ETH-PERP');
  expect(document.querySelector('[role=option][aria-selected=true]')?.textContent).toContain('Chart 2 → SOL');
  await enter();
  expect(market()).toBe('SOL-PERP');
  read.mockReturnValue({ is: 'known', value: {}, at: Date.now() });
  await asks('');
  await repeatSearch();
  expect(rows()[0]?.textContent).toContain('No confirmed matches');
  await enter();
  expect(market()).toBe('SOL-PERP');
  expect(went).toEqual([]);
});

// Catches a second chart being mistaken for a second match, or a trip to Scanner moving the charts.
it('offers both directions between scan rules and a partial chart preview', async () => {
  await prepareCharts();
  vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: { 'ETH-PERP': ranked('80', '20')['ETH-PERP']! }, at: Date.now() });
  await asks('scan Morning Breakouts');
  const before = bench.store.read().desk;
  await scanAction('Check matches for charts');
  expect(rows()[0]?.textContent).toMatch(/Chart 2 → ETH .*Chart 3 outside results/);
  expect(bench.store.read().desk).toEqual(before);
  await scanAction('Open scan rules');
  expect(panels('scanner')[0]?.dataset['scan']).toBe('r');
  expect(went).toEqual([]);
});

// Catches an empty preview left waiting for another key after the first live prices arrive.
it('refreshes a visible scan from the shared market feed and stops when Search closes', async () => {
  await prepareCharts();
  const listeners = new Set<() => void>();
  let prices: Known<Readonly<Record<string, Quote>>> = { is: 'loading' };
  Object.assign(plug, {
    quotes: {
      read: () => prices,
      watch: (f: () => void) => (listeners.add(f), () => void listeners.delete(f)),
    },
  });
  await asks('scan Morning Breakouts charts');
  expect(rows()[0]?.textContent).toContain('Waiting for current');
  await act(async () => {
    prices = { is: 'known', value: ranked('80', '20'), at: Date.now() };
    for (const f of listeners) f();
  });
  expect(rows()[0]?.textContent).toContain('Chart 2 → ETH');
  await enter();
  expect(document.querySelector('.commandFoot [role=status]')?.textContent).toContain('just changed');
  await act(async () => look(null));
  expect(listeners.size).toBe(0);
  expect(went).toEqual([]);
});

// Catches: an old quote painted as a current result, or a different symbol sliding into the selection just before Enter.
it('refuses a changed ranking, old prices, no matches and a desk with only linked charts', async () => {
  const ids = await prepareCharts(),
    { store } = bench;
  const read = vi.spyOn(quotes, 'read').mockReturnValue({ is: 'known', value: ranked('80', '20'), at: Date.now() });
  const before = store.read().desk;
  await asks('scan Morning Breakouts charts');
  read.mockReturnValue({ is: 'known', value: ranked('20', '80'), at: Date.now() });
  await enter();
  expect(document.querySelector('.commandFoot [role=status]')?.textContent).toContain('just changed');
  expect(store.read().desk).toBe(before);
  await act(async () => look(null));
  read.mockReturnValue({ is: 'old', value: ranked('80', '20'), at: 0 });
  await asks('scan Morning Breakouts charts');
  await enter();
  expect(document.body.textContent).toContain('Waiting for current');
  await act(async () => look(null));
  read.mockReturnValue({ is: 'known', value: {}, at: Date.now() });
  await asks('scan Morning Breakouts charts');
  await enter();
  expect(document.body.textContent).toContain('No confirmed matches');
  expect(store.read().desk).toBe(before);
  await act(async () => look(null));
  await act(async () => ids.forEach((id) => store.link(id, 2, 'SOL-PERP')));
  const linked = store.read().desk;
  await asks('scan Morning Breakouts charts');
  await enter();
  expect(document.body.textContent).toContain('Add an independent chart');
  expect(store.read().desk).toBe(linked);
  expect(went).toEqual([]);
});

// Catches: saving an old match or ticket settings with a scan, or losing a custom interval on the next read.
it('keeps only the independent chart settings and discards broken setups', async () => {
  const ids = await prepareCharts(),
    { store } = bench;
  await act(async () =>
    ids.slice(0, 2).forEach((id, i) =>
      store.set1(
        id,
        {
          chosen: { ...templates[i], vs: ['SOL-PERP'], market: 'ETH-PERP', risk: 'unrelated' },
        },
        'Chart',
      ),
    ),
  );
  const saved = settingsHere(store);
  expect(saved?.slice(0, 2)).toEqual(templates);
  expect(chartSettings(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
  expect(chartSettings([{ step: '0h' }])).toBeUndefined();
  expect(chartSettings([{ step: '1h', studies: [{ id: 'ema', key: 'ema', p: [-1] }] }])).toBeUndefined();
});

// Catches a ranking preview that quietly drops a filter, saves a result instead of a rule or reassigns the order.
it('previews the full BTC leaders request, saves the rules and can stop the watch after Search closes', async () => {
  const ids = await prepareCharts();
  const hour = 3600000,
    top = Math.floor(Date.now() / hour) * hour;
  const series = (loss: number) =>
    Array.from({ length: 25 }, (_, i) => ({ t: top - (24 - i) * hour, o: 200, h: 201, l: 1, c: 200 - i * loss, v: i === 23 ? 20 : 10 }));
  Object.assign(plug, { lately: live({ 'BTC-PERP': series(6), 'ETH-PERP': series(5), 'SOL-PERP': series(4), 'LINK-PERP': series(3) }) });
  const original = bench.store.read().desks.links;
  await asks(
    'Show me markets outperforming BTC over four hours, with rising volume and RSI below 40. Put the three strongest on my independent charts and notify me when another qualifies.',
  );
  expect(rows()[0]?.textContent).toContain('Top 3 charts and notify');
  expect(rows()[0]?.textContent).toContain('LINK');
  expect(rows()[0]?.textContent).toContain('RSI 14 below 40');
  expect(known.find((x) => x.name === 'BTC leaders')).toBeUndefined();
  await enter();
  expect(bench.store.read().desk.boxes[ids[0]!]).toMatchObject({ market: 'LINK-PERP', link: 0 });
  expect(bench.store.read().desks.links).toEqual(original);
  expect(known.find((x) => x.name === 'BTC leaders')?.set.when).toHaveLength(3);
  expect(told.join(' ')).toContain('Watching BTC leaders');
  const leaders = () => rows().find((r) => r.querySelector('.k-title')?.textContent === 'BTC leaders');
  await asks('my scans');
  expect(leaders()?.textContent).toContain('Watching on this desk');
  await asks('stop watching btc leaders');
  expect(rows()[0]?.textContent).toContain('Stop BTC leaders notifications');
  await enter();
  expect(told.join(' ')).toContain('Stopped watching BTC leaders');
  await asks('my scans');
  expect(leaders()?.textContent).toContain('Watch off');
  expect(went).toEqual([]);
});

// A quiet market is a reason to watch. Never silently repurpose Enter or move a chart.
it('offers a separate watch action when BTC leaders has no confirmed matches', async () => {
  await prepareCharts();
  Object.assign(plug, { lately: live({}) });
  const before = bench.store.read().desk;
  await asks('btc leaders charts and notify');
  expect(rows()[0]?.textContent).toContain('No confirmed matches');
  expect(rows()[0]?.textContent).toContain('watch btc leaders');
  await enter();
  expect(known).toHaveLength(0);
  await act(async () => void field().dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true })));
  const action = [...document.querySelectorAll<HTMLElement>('.inkmenu .k-act')].find((e) =>
    e.textContent?.includes('Watch BTC leaders without changing charts'),
  );
  expect(action).toBeDefined();
  await act(async () => action!.click());
  expect(told.join(' ')).toContain('Watching BTC leaders');
  expect(bench.store.read().desk).toEqual(before);
  await asks('btc leaders charts and notify');
  expect(rows()[0]?.textContent).toContain('Watching on this desk');
  expect(went).toEqual([]);
});

// Catches overwriting a trader's own scan under the same name.
it('leaves a different BTC leaders scan untouched when asking for the preset', async () => {
  save('ann', scan('mine', 'BTC leaders', breakout));
  const original = localStorage.getItem(KEY('ann'));
  await asks('btc leaders charts and notify');
  expect(rows()[0]?.textContent).toMatch(/another scan|rename it/i);
  await enter();
  expect(localStorage.getItem(KEY('ann'))).toBe(original);
  expect(went).toEqual([]);
});

// Catches a watch lost when Search closes, or a fourth qualifier replacing a chart or the draft.
it('keeps three BTC leaders in place when the next closed hour brings in a fourth', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  try {
    const hour = 3_600_000,
      top = Date.UTC(2026, 11, 31, 1);
    vi.setSystemTime(top + hour - 1500);
    // All five prices fall. The three smallest declines lead BTC. ADA also beats BTC, but
    // its volume is flat until the open bar closes, and even then it ranks only fourth.
    const losses = { BTC: 6, ETH: 5, SOL: 4, LINK: 3, ADA: 5.5 };
    const instruments = markets.read();
    if (instruments.is !== 'known') throw Error('Expected markets');
    const days = (length: number) =>
      Object.fromEntries(
        Object.entries(losses).map(([coin, loss]) => [
          coin + '-PERP',
          Array.from({ length }, (_, i) => ({
            t: top - (24 - i) * hour,
            o: 200,
            h: 201,
            l: 1,
            c: 200 - i * loss,
            v: i >= 24 ? 30 : i === 23 && coin !== 'ADA' ? 20 : 10,
          })),
        ]),
      );
    let bars = days(25);
    const watchers = new Set<() => void>();
    Object.assign(plug, {
      markets: live([...instruments.value, { ...instruments.value[0]!, id: 'ADA-PERP', base: 'ADA' }]),
      quotes: live(Object.fromEntries(Object.keys(losses).map((c) => [c + '-PERP', partial<Quote>({ mark: '100', volume24h: '9000' })]))),
      lately: {
        read: () => ({ is: 'known', at: Date.now(), value: bars }),
        watch: (f: () => void) => {
          watchers.add(f);
          return () => watchers.delete(f);
        },
      },
    });
    const { store } = bench;
    await act(async () => {
      store.open('scan');
      store.add('chart', { link: 0, market: 'SOL-PERP' });
    });
    const ids = store.beside().slice(0, 3);
    expect(ids).toHaveLength(3);
    const size = panels('ticket')[0]!.querySelector('input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(size, '37');
      size.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await asks('btc leaders charts and notify');
    expect(rows()[0]?.textContent).toContain('Top 3 charts and notify');
    await enter();
    const leaders = () => ids.map((id) => store.read().desk.boxes[id]?.market);
    expect(leaders()).toEqual(['LINK-PERP', 'SOL-PERP', 'ETH-PERP']);
    expect(field()).toBeNull();
    const notices = () => told.filter((s) => s.startsWith('New matches'));
    const tick = (n: number) =>
      act(() => {
        bars = days(n);
        for (const f of watchers) f();
        vi.advanceTimersByTime(3000);
      });
    tick(25); // The hour turned but its replacement data has not arrived.
    expect(notices()).toEqual([]);
    tick(26);
    tick(26); // An unchanged repeat must not ring twice.
    expect(notices()).toEqual(['New matches · BTC leaders · ADA']);
    expect(leaders()).toEqual(['LINK-PERP', 'SOL-PERP', 'ETH-PERP']);
    expect([size.isConnected, size.value, panels('ticket')[0]!.dataset['shows'], went]).toEqual([true, '37', 'BTC-PERP', []]);
  } finally {
    vi.useRealTimers();
  }
});
