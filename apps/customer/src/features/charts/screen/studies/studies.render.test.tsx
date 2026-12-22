// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Candle, Loadable } from '../../../../data/types';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { DeskMarket } from '../../../trade';
import type { ChartHost } from '../chart-host';
import type { Print } from './math';
import { StudiesBar, type StudiesBarProps, type StudyGroupLink } from './StudiesBar';
import { TestSessionProvider } from '../../../session';

const TEST_NOW_MS = 59 * 3_600_000;
const LOADING = { status: 'loading' as const };
const world = {
  tape: { status: 'empty' } as Loadable<Print[]>,
  higher: { status: 'empty' } as Loadable<Candle[]>,
};
const snapCache = new Map<string, { sig: string; value: unknown }>();
function stableSnap(slot: string, value: unknown) {
  const sig = JSON.stringify(value);
  const prev = snapCache.get(slot);
  if (prev && prev.sig === sig) return prev.value;
  snapCache.set(slot, { sig, value });
  return value;
}
function tapeSnap(symbol: string) {
  if (world.tape.status !== 'ready') return world.tape;
  return stableSnap(`tape:${symbol}`, {
    status: 'ready',
    asOf: world.tape.asOf,
    data: world.tape.data.map((p) => ({ symbol, timestamp: p.t, side: p.side, amount: p.amount, price: p.price })),
  });
}
function higherSnap(interval: string) {
  if (world.higher.status !== 'ready') return world.higher;
  return stableSnap(`higher:${interval}`, {
    status: 'ready',
    asOf: world.higher.asOf,
    data: world.higher.data.map((c) => [c.t, c.o, c.h, c.l, c.c, c.v]),
  });
}
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => {
      if (key.startsWith('studies-tape:')) return tapeSnap(key.split(':')[1]!);
      if (key.startsWith('desk-candles:')) return higherSnap(key.split(':')[2]!);
      return LOADING;
    },
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeSeries {
  def: unknown;
  opts: Record<string, unknown>;
  pane: number;
  data: Array<{ time: number; value?: number }>;
  removed: boolean;
  setData(data: Array<{ time: number; value?: number }>): void;
  update(point: { time: number; value?: number }): void;
  seriesType(): string;
  options(): Record<string, unknown>;
}

const indexOf = (time: number) => time / 900;

function fakeHost(): {
  host: ChartHost;
  made: FakeSeries[];
  move: (time: number | undefined) => void;
  view: { range: { from: number; to: number } | null };
} {
  const made: FakeSeries[] = [];
  const crosshair: Array<(param: { time?: number }) => void> = [];
  const view: { range: { from: number; to: number } | null } = { range: null };
  const newest = () => Math.max(239, ...made.filter((s) => !s.removed).flatMap((s) => s.data.map((point) => indexOf(point.time))));
  const chart = {
    addSeries(def: unknown, opts: Record<string, unknown>, pane = 0) {
      const s: FakeSeries = {
        def,
        opts,
        pane,
        data: [],
        removed: false,
        setData(data) {
          this.data = data;
        },
        update(point) {
          this.data = [...this.data.filter(({ time }) => time < point.time), point];
        },
        seriesType: () => (def === 'HistogramSeries' ? 'Histogram' : 'Line'),
        options: () => opts,
      };
      made.push(s);
      return s;
    },
    removeSeries(s: FakeSeries) {
      const before = newest();
      s.removed = true;
      const moved = newest() - before;
      if (view.range) view.range = { from: view.range.from + moved, to: view.range.to + moved };
    },
    timeScale: () => ({
      getVisibleLogicalRange: () => view.range,
      setVisibleLogicalRange: (range: { from: number; to: number }) => {
        view.range = range;
      },
    }),
    panes: () => [],
    removePane: () => undefined,
    subscribeCrosshairMove: (handler: (param: { time?: number }) => void) => crosshair.push(handler),
    unsubscribeCrosshairMove: (handler: (param: { time?: number }) => void) => crosshair.splice(crosshair.indexOf(handler), 1),
  };
  const host: ChartHost = Object.assign({} as ChartHost, {
    lib: { LineSeries: 'LineSeries', HistogramSeries: 'HistogramSeries' },
    chart,
    main: { attachPrimitive: () => undefined, detachPrimitive: () => undefined },
    element: document.createElement('div'),
    tickSize: '0.01',
    symbol: 'BTC/USDT',
  });
  return { host, made, move: (time) => crosshair.forEach((handler) => handler({ time })), view };
}

const STEP = 900_000;
const bars = (n: number, volume = '5'): Candle[] =>
  Array.from({ length: n }, (_, i) => {
    const c = String(100 + (i % 10));
    return { t: i * STEP, o: c, h: String(101 + (i % 10)), l: String(99 + (i % 10)), c, v: volume, filled: false };
  });
const market: DeskMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  lotSize: '0.001',
  minAmount: '0.001',
  minCost: '5',
  open: true,
  state: 'OPEN',
};
const ready = <T,>(data: T): Loadable<T> => ({ status: 'ready', data, asOf: 0 });

let host: HTMLDivElement;
let root: Root | null = null;
let fake: ReturnType<typeof fakeHost>;

async function render(
  props: {
    interval?: string;
    bars?: Candle[] | null;
    workbench?: string;
    percent?: boolean;
    replaying?: boolean;
    group?: StudyGroupLink;
    treeSlot?: HTMLElement | null;
    menu?: StudiesBarProps['menu'];
  } = {},
) {
  root ??= createRoot(host);
  const mounted = root;
  await act(async () =>
    mounted.render(
      <TestSessionProvider value={{ userId: 'u1', api: {} }}>
        <StudiesBar
          host={fake.host}
          market={market}
          interval={(props.interval ?? '15m') as never}
          bars={props.bars === undefined ? bars(240) : props.bars}
          workbench={props.workbench}
          percent={props.percent}
          replaying={props.replaying}
          group={props.group}
          treeSlot={props.treeSlot}
          menu={props.menu}
        />
      </TestSessionProvider>,
    ),
  );
}

const click = (node: Element | null | undefined) => act(async () => node?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
const typeInto = (node: Element | null | undefined, value: string) =>
  act(async () => {
    const input = node as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
const choose = (node: Element | null | undefined, value: string) =>
  act(async () => {
    const select = node as HTMLSelectElement;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
const buttonNamed = (label: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === label || node.textContent?.trim() === label);
const field = (label: string) =>
  [...document.querySelectorAll('.st-field')]
    .find((node) => node.querySelector(':scope > span, :scope > label')?.textContent === label)
    ?.querySelector('input, select') ?? null;
const legend = () => host.querySelector('[data-testid="study-legend"]')?.textContent ?? '';
const chips = () => [...host.querySelectorAll('.st-chip')].map((node) => node.textContent);
const store = (workbench = 'main') => JSON.parse(localStorage.getItem(`charts-studies:u1:${workbench}`) ?? 'null');

async function addStudy(search: string, name: string) {
  await click(buttonNamed('Indicators', host));
  await typeInto(document.querySelector('.st-search input[role="searchbox"]'), search);
  await click(buttonNamed(`Add ${name}`));
}

const EMPTY = JSON.stringify({ studies: [], remembered: {}, legendAlways: false });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
  setDefaultPoller(testPoller);
  snapCache.clear();
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  localStorage.setItem('charts-studies:u1:main', EMPTY);
  localStorage.setItem('charts-studies:u1:w2', EMPTY);
  fake = fakeHost();
  world.tape = { status: 'empty' };
  world.higher = { status: 'empty' };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
  setDefaultPoller(null);
  vi.useRealTimers();
});

describe('a fresh workbench', () => {
  it('draws a volume bar in the dimmed gain or loss colour of its candle, never the text colour (#14330)', async () => {
    localStorage.clear();
    const mixed = bars(240).map((b, i) => (i % 2 === 0 ? b : { ...b, o: String(Number(b.c) + 1) }));
    const box = fake.host.element as HTMLElement;
    document.body.append(box);
    box.style.setProperty('--market-vol-up', 'rgb(1, 2, 3)');
    box.style.setProperty('--market-vol-down', 'rgb(4, 5, 6)');
    box.style.setProperty('--lit-text-1', 'rgb(9, 9, 9)');
    await render({ bars: mixed });
    const volume = fake.made.find((s) => !s.removed && s.pane === 1);
    const colours = (volume?.data ?? []) as Array<{ color?: string }>;
    expect(colours[0]?.color).toBe('rgb(1, 2, 3)');
    expect(colours[1]?.color).toBe('rgb(4, 5, 6)');
    expect(new Set(colours.map((p) => p.color))).toEqual(new Set(['rgb(1, 2, 3)', 'rgb(4, 5, 6)']));
  });

  it('starts with Volume on, and removing it is kept', async () => {
    localStorage.clear();
    await render();
    expect(chips()).toEqual(['Volume']);
    expect(fake.made.filter((s) => !s.removed && s.pane === 1)).toHaveLength(1);
    await click(buttonNamed('Settings for Volume'));
    await click(buttonNamed('Remove study'));
    expect(chips()).toEqual([]);
    expect(store().studies).toEqual([]);
  });
});

describe('the indicator dialog', () => {
  it('finds RSI under Oscillators and Add puts it in a sub-pane', async () => {
    await render();
    await click(buttonNamed('Indicators', host));
    await typeInto(document.querySelector('.st-search input[role="searchbox"]'), 'rsi');
    const group = document.querySelector('section[aria-label="Oscillators"]');
    expect(group?.textContent).toContain('Relative Strength Index');
    expect(document.querySelector('section[aria-label="Trend"]')).toBeNull();
    await click(buttonNamed('Add Relative Strength Index'));
    expect(chips()).toEqual(['RSI 14']);
    const drawn = fake.made.filter((s) => !s.removed);
    expect(drawn.length).toBeGreaterThan(0);
    expect(drawn.every((s) => s.pane === 1)).toBe(true);
    expect(store().studies[0]).toMatchObject({ kind: 'rsi', inputs: { period: '14' } });
  });
});

describe('settings', () => {
  it('a moving average with period 50 on highs draws those values in the colour chosen', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await click(buttonNamed('Settings for Simple moving average 20'));
    await choose(field('Source'), 'high');
    await typeInto(field('Period'), '50');
    await choose(field('Colour'), 'ma-2');
    await click(buttonNamed('Apply'));
    expect(store().studies[0]).toMatchObject({ inputs: { period: '50', source: 'high' }, color: 'ma-2' });
    expect(chips()).toEqual(['SMA 50']);
    const overlay = fake.made.find((s) => s.pane === 0 && !s.removed);
    const highs = bars(240).map((b) => Number(b.h));
    const expected = highs.slice(0, 50).reduce((a, b) => a + b, 0) / 50;
    expect(overlay?.data[49]?.value).toBeCloseTo(Number(expected.toFixed(2)), 10);
    expect(overlay?.data[48]?.value).toBeUndefined();
  });

  it('each indicator added takes a colour of its own, and the settings name the colours (#13389)', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await addStudy('ema', 'Exponential moving average');
    await addStudy('vwap', 'Volume-weighted average price');
    await addStudy('bollinger', 'Bollinger Bands');
    const colours = store().studies.map((s: { color: string }) => s.color);
    expect(colours).toHaveLength(4);
    expect(new Set(colours).size).toBe(4);
    await click(buttonNamed('Settings for Simple moving average 20'));
    const offered = [...(field('Colour') as HTMLSelectElement).options];
    expect(offered.slice(0, 3).map((o) => o.textContent)).toEqual(['Amber', 'Yellow', 'Pink']);
    expect(offered[0]!.style.color).toBe('var(--lit-study-1)');
  });

  it("the desk's price chart names each indicator with its value, in its line's colour, with no setting turned on (#13389)", async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await addStudy('ema', 'Exponential moving average');
    await render({ menu: { managing: false, rows: () => null } });
    const labels = [...fake.host.element.querySelectorAll<HTMLElement>('[data-testid="study-price-labels"] > p')];
    expect(labels.map((p) => p.querySelector('.st-pane-label-name')?.textContent)).toEqual(['SMA 20', 'EMA 20']);
    expect(labels[0]!.querySelector('.st-pane-label-value')?.textContent).toBe('104.50');
    const colours = labels.map((p) => [...p.querySelectorAll('span')].map((span) => span.style.color));
    expect(colours).toEqual([
      ['var(--lit-study-1)', 'var(--lit-study-1)'],
      ['var(--lit-study-3)', 'var(--lit-study-3)'],
    ]);
  });

  // Catches: hiding a study from the chart takes its legend row with it, so the trader has nothing left there to bring it back; the types allow a row to go, and the menu's own test never reads the chart.
  it('in a keyed legend each study says its name, its settings and its value beside its keys, and a hidden one keeps its row and its way back', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await addStudy('ema', 'Exponential moving average');
    const menu: StudiesBarProps['menu'] = {
      managing: false,
      rows: () => null,
      legend: {
        keys: (study) => (
          <button type="button" aria-label={`${study.shown ? 'Hide' : 'Show'} ${study.name}`} onClick={study.toggle}>
            eye
          </button>
        ),
        more: (count) => `+${count} indicators`,
        values: (count) => `+${count} values`,
        also: [],
      },
    };
    await render({ menu });
    const rows = () => [...fake.host.element.querySelectorAll<HTMLElement>('[data-testid="study-price-labels"] > p')];
    const said = () =>
      rows().map((p) => [p.querySelector('.st-pane-label-name')?.textContent, p.querySelector('.st-pane-label-value')?.textContent]);
    expect(said()).toEqual([
      ['SMA 20', '104.50'],
      ['EMA 20', expect.stringMatching(/^\d/)],
    ]);
    expect(rows().map((p) => p.querySelector<HTMLElement>('.st-pane-label-mark')!.style.backgroundColor)).toEqual([
      'var(--lit-study-1)',
      'var(--lit-study-3)',
    ]);
    await click(rows()[0]!.querySelector('button'));
    expect(said()).toEqual([
      ['SMA 20', undefined],
      ['EMA 20', expect.stringMatching(/^\d/)],
    ]);
    expect(rows()[0]!.dataset.off).toBe('');
    await click(rows()[0]!.querySelector('button'));
    expect(said()[0]).toEqual(['SMA 20', '104.50']);
  });

  it('a blank period keeps Apply disabled and says so, and fills nothing in', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await click(buttonNamed('Settings for Simple moving average 20'));
    await typeInto(field('Period'), '');
    expect(document.body.textContent).toContain('Enter a period');
    expect((buttonNamed('Apply') as HTMLButtonElement).disabled).toBe(true);
    expect(store().studies[0].inputs.period).toBe('20');
  });

  it('a removed study comes back with the settings it was removed with', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await click(buttonNamed('Settings for Simple moving average 20'));
    await typeInto(field('Period'), '50');
    await click(buttonNamed('Apply'));
    await click(buttonNamed('Settings for Simple moving average 50'));
    await click(buttonNamed('Remove study'));
    expect(chips()).toEqual([]);
    await addStudy('sma', 'Simple moving average');
    expect(chips()).toEqual(['SMA 50']);
  });
});

describe('visibility per interval', () => {
  it('a study hidden on 1h shows on the other intervals, the setting is remembered, and the 1h legend says so', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await click(buttonNamed('Settings for Simple moving average 20'));
    await click(document.querySelector('input[aria-label="Shown on 1h"]'));
    await click(buttonNamed('Apply'));
    expect(store().studies[0].hiddenOn).toEqual(['1h']);
    await render({ interval: '1h' });
    expect(legend()).toContain('Hidden on this interval');
    expect(fake.made.filter((s) => !s.removed)).toHaveLength(0);
    await render({ interval: '15m' });
    expect(fake.made.filter((s) => !s.removed).length).toBeGreaterThan(0);
  });
});

describe('the object tree', () => {
  it('lists every study in the tree slot; hiding one there hides it on this interval only, and Remove removes it', async () => {
    const slot = document.createElement('div');
    document.body.appendChild(slot);
    onTestFinished(() => slot.remove());
    await render({ treeSlot: slot });
    await addStudy('sma', 'Simple moving average');
    const rows = () => [...slot.querySelectorAll('[data-study-id]')];
    expect(rows().map((r) => r.getAttribute('data-study-id'))).toEqual(store().studies.map((st: { id: string }) => st.id));
    expect(rows().map((r) => r.getAttribute('data-study-id'))).toContain('sma-1');
    const sma = () => slot.querySelector('[data-study-id="sma-1"]')!;
    const inTree = (text: string) => [...sma().querySelectorAll('button')].find((b) => b.textContent === text);
    await click(inTree('Hide on 15m'));
    expect(store().studies.find((s: { id: string }) => s.id === 'sma-1')!.hiddenOn).toEqual(['15m']);
    expect(sma().getAttribute('data-shown-here')).toBe('false');
    expect(legend()).toContain('Hidden on this interval');
    await click(inTree('Show on 15m'));
    expect(store().studies.find((s: { id: string }) => s.id === 'sma-1')!.hiddenOn).toEqual([]);
    await click(inTree('Remove Simple moving average 20'));
    expect(rows().map((r) => r.getAttribute('data-study-id'))).not.toContain('sma-1');
    expect(rows()).toHaveLength(store().studies.length);
  });
});

describe('legend and data window', () => {
  it('with the legend always shown, the last bar’s values show without a pointer', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    expect(legend()).not.toMatch(/\d\.\d\d/);
    await click(host.querySelector('.st-check input[type="checkbox"]'));
    const closes = bars(240)
      .slice(-20)
      .map((b) => Number(b.c));
    const sma20 = (closes.reduce((a, b) => a + b, 0) / 20).toFixed(2);
    const row = host.querySelector('[data-study="sma-1"]');
    expect(row?.textContent).toContain(sma20);
  });

  it('the data window reads every series at the bar under the pointer', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await click(host.querySelector('button.st-toggle'));
    expect(host.querySelector('[data-testid="data-window"]')?.textContent).toContain('Move the pointer over the chart');
    const target = bars(240)[100]!;
    await act(async () => fake.move(target.t / 1000));
    const windowText = host.querySelector('[data-testid="data-window"]')?.textContent ?? '';
    expect(windowText).toContain(target.c);
    expect(windowText).toContain(target.h);
    expect(windowText).toContain('SMA 20');
  });
});

describe('refusals say what is missing', () => {
  it('Ichimoku with 40 bars names the 52 bars it needs and draws no cloud', async () => {
    await render({ bars: bars(40) });
    await addStudy('ichimoku', 'Ichimoku Cloud');
    expect(legend()).toContain('Leading B: Needs 52 bars');
    expect(fake.made.filter((s) => !s.removed).map((s) => s.def)).toContain('LineSeries');
  });

  it('on a market with no trades (no bars), volume delta and the profile both say there are no public trades and draw nothing', async () => {
    world.tape = { status: 'empty' };
    await render({ bars: [] });
    await addStudy('delta', 'Volume delta');
    await addStudy('profile', 'Volume profile');
    const rows = (id: string) => host.querySelector(`[data-study="${id}"]`)?.textContent ?? '';
    expect(rows('volume-delta-1')).toContain('No public trades for this market.');
    expect(rows('volume-profile-1')).toContain('No public trades for this market.');
    expect(fake.made.filter((s) => !s.removed)).toHaveLength(0);
  });

  it('a volume profile reads the tape and marks its point of control', async () => {
    const prints: Print[] = [
      { t: 0, side: 'buy', amount: '2', price: '100' },
      { t: 1, side: 'sell', amount: '1', price: '101' },
      { t: 2, side: 'buy', amount: '4', price: '101' },
    ];
    world.tape = ready(prints);
    await render();
    await addStudy('profile', 'Volume profile');
    const poc = host.querySelector('tr[data-poc]');
    expect(poc?.textContent).toContain('4.000');
    expect(poc?.textContent).toContain('1.000');
    expect(legend()).toContain('Point of control');
  });

  it('open interest is refused by name and nothing is drawn for it', async () => {
    await render();
    await addStudy('open interest', 'Open interest');
    expect(legend()).toContain('Open interest is not published for BTC/USDT.');
    expect(fake.made.filter((s) => !s.removed)).toHaveLength(0);
  });

  it('a higher-timeframe study on the chart’s own interval refuses; a coarser one reads the bars', async () => {
    await render();
    await addStudy('higher', 'Higher-timeframe moving average');
    await click(buttonNamed('Settings for Higher-timeframe moving average 20'));
    await choose(field('Interval'), '15m');
    await click(buttonNamed('Apply'));
    expect(legend()).toContain('Choose an interval coarser than this chart.');

    const htfBars = bars(60).map((b, i) => ({ ...b, t: i * 3_600_000 }));
    world.higher = ready(htfBars);
    await click(buttonNamed('Settings for Higher-timeframe moving average 20'));
    await choose(field('Interval'), '1h');
    await click(buttonNamed('Apply'));
    expect(legend()).toContain('Higher bars read: 60');
  });

  it('studies belong to one workbench: another workbench keeps its own list', async () => {
    await render({ workbench: 'w2' });
    await addStudy('sma', 'Simple moving average');
    expect(store('w2').studies.map((s: { kind: string }) => s.kind)).toEqual(['sma']);
    expect(store('main').studies).toEqual([]);
  });
});

describe('a sync group command reaches every chart once', () => {
  const link = (over: Partial<StudyGroupLink>): StudyGroupLink => ({
    size: 2,
    command: { nonce: 3, kind: 'sma' },
    appliedNonce: () => 0,
    onApplied: vi.fn(),
    onApplyToGroup: vi.fn(),
    ...over,
  });

  it('a chart whose studies bar mounts after the command fired still applies it, once', async () => {
    const group = link({ appliedNonce: () => 2 });
    await render({ group });
    expect(chips()).toEqual(['SMA 20']);
    expect(group.onApplied).toHaveBeenCalledWith(3);
    expect(store().studies.map((s: { kind: string }) => s.kind)).toEqual(['sma']);
  });

  it('a chart that already applied the command does not add it again', async () => {
    const group = link({ appliedNonce: () => 3 });
    await render({ group });
    expect(chips()).toEqual([]);
    expect(group.onApplied).not.toHaveBeenCalled();
  });
});

describe('the chart as drawn', () => {
  it('in percent mode the overlay studies are refused by name, and a study in its own pane still draws', async () => {
    await render({ percent: true });
    await addStudy('sma', 'Simple moving average');
    expect(legend()).toContain('Studies on price are off in percent mode. Switch the scale back to price.');
    expect(fake.made.filter((s) => !s.removed)).toHaveLength(0);
    await addStudy('rsi', 'Relative Strength Index');
    expect(fake.made.filter((s) => !s.removed && s.pane === 1).length).toBeGreaterThan(0);
  });

  it('a replay reads the trades before its last drawn bar closes, and the whole tape when it is not replaying', async () => {
    const STEP_MS = 900_000;
    const prints: Print[] = [
      { t: 50 * STEP_MS + 1000, side: 'buy', amount: '2', price: '100' },
      { t: 150 * STEP_MS, side: 'sell', amount: '1', price: '101' },
    ];
    world.tape = ready(prints);
    await render({ bars: bars(100), replaying: true });
    await addStudy('profile', 'Volume profile');
    expect(legend()).toContain('Public trades read: 1');
    await render({ bars: bars(100), replaying: false });
    expect(legend()).toContain('Public trades read: 2');
  });

  it('adding, changing or removing a study leaves the same candles in view, with Ichimoku drawing ahead or not (#13506)', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await addStudy('ema', 'Exponential moving average');
    await addStudy('ichimoku', 'Ichimoku Cloud');
    expect(Math.max(...fake.made.filter((s) => !s.removed).flatMap((s) => s.data.map((p) => indexOf(p.time))))).toBe(239 + 26);
    const inView = { from: 150, to: 230 };
    fake.view.range = inView;
    await addStudy('bollinger', 'Bollinger Bands');
    expect(fake.view.range).toEqual(inView);
    const remove = async (name: string, chip: string) => {
      const settings = [...host.querySelectorAll('button.st-chip')].find((node) =>
        node.getAttribute('aria-label')?.startsWith(`Settings for ${name} `),
      );
      expect(settings, name).toBeDefined();
      await click(settings);
      await click(buttonNamed('Remove study'));
      expect(chips(), name).not.toContain(chip);
      expect(fake.view.range, name).toEqual(inView);
    };
    await remove('Simple moving average', 'SMA 20');
    await remove('Exponential moving average', 'EMA 20');
    await remove('Ichimoku Cloud', 'Ichimoku 9 26 52');
    expect(chips()).toEqual(['BB 20 2']);
    await remove('Bollinger Bands', 'BB 20 2');
    expect(chips()).toEqual([]);
  });

  it('a new poll updates the drawn values in place and removes no pane, so a dragged pane keeps its height', async () => {
    await render();
    await addStudy('rsi', 'Relative Strength Index');
    const made = fake.made.length;
    await render({ bars: bars(241) });
    expect(fake.made).toHaveLength(made);
    expect(fake.made.some((s) => s.removed)).toBe(false);
    const rsi = fake.made.find((s) => s.pane === 1 && !s.removed);
    expect(rsi?.data).toHaveLength(241);
  });
});
