// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle } from '../../../../data/types';
import type { DeskMarket } from '../../../trade';
import type { ChartHost } from '../chart-host';

// TEST bars and TEST trades, not published figures.
const world = vi.hoisted(() => ({
  tape: { status: 'empty' } as unknown,
  higher: { status: 'empty' } as unknown,
}));
vi.mock('../../../session/session', () => ({ useSession: () => ({ userId: 'u1', api: {} }) }));
vi.mock('./data', () => ({ useTape: () => world.tape }));
vi.mock('../../../trade/screen/chart/candles', async (original) => ({
  ...(await original<typeof import('../../../trade')>()),
  useChartCandles: () => world.higher,
}));
import { StudiesBar, type StudiesBarProps, type StudyGroupLink } from './StudiesBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

interface FakeSeries {
  def: unknown;
  opts: Record<string, unknown>;
  pane: number;
  data: Array<{ time: number; value?: number }>;
  removed: boolean;
  setData(data: Array<{ time: number; value?: number }>): void;
  seriesType(): string;
  options(): Record<string, unknown>;
}

/** The bar index a point's time falls on: the TEST bars below are 15 minutes apart from time 0. */
const indexOf = (time: number) => time / 900;

/**
 * A chart host with the parts the studies use: it records what is added, and which pane it went to. Its time scale keeps
 * the view as the library does when a series is removed: at the same distance from the newest point, so a removed series
 * that drew ahead of the last bar (Ichimoku's leading spans) moves the view back by those bars.
 */
function fakeHost(): {
  host: ChartHost;
  made: FakeSeries[];
  move: (time: number | undefined) => void;
  view: { range: { from: number; to: number } | null };
} {
  const made: FakeSeries[] = [];
  const crosshair: Array<(param: { time?: number }) => void> = [];
  const view: { range: { from: number; to: number } | null } = { range: null };
  // The candles are a series of the chart's own: the newest point is never before the last of the 240 TEST bars.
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
  const host = {
    lib: { LineSeries: 'LineSeries', HistogramSeries: 'HistogramSeries' },
    chart,
    main: {},
    element: document.createElement('div'),
    tickSize: '0.01',
    symbol: 'BTC/USDT',
  } as unknown as ChartHost;
  return { host, made, move: (time) => crosshair.forEach((handler) => handler({ time })), view };
}

const STEP = 900_000; // 15 minutes, in ms
/** TEST bars: closes cycle 100 to 109, highs one above, lows one below, volume 5 unless `volume` says otherwise. */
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
      />,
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
const buttonNamed = (label: string, scope: ParentNode = document) =>
  [...scope.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === label || node.textContent?.trim() === label);
/** A field in a settings dialog, found by the words of its label. */
const field = (label: string) =>
  [...document.querySelectorAll('.st-field')]
    .find((node) => node.querySelector(':scope > span, :scope > label')?.textContent === label)
    ?.querySelector('input, select') ?? null;
const chips = () => [...host.querySelectorAll('.st-chip')].map((node) => node.textContent);
const store = (workbench = 'main') => JSON.parse(localStorage.getItem(`charts-studies:u1:${workbench}`) ?? 'null');

/** Adds a study by searching the dialog for its name and pressing its Add. */
async function addStudy(search: string, name: string) {
  await click(buttonNamed('Indicators', host));
  await typeInto(document.querySelector('.st-search input[role="searchbox"]'), search);
  await click(buttonNamed(`Add ${name}`));
}

const EMPTY = JSON.stringify({ studies: [], remembered: {}, legendAlways: false });
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  // Most tests start from a workbench with no studies; the Volume default has its own tests below.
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
});

describe('settings', () => {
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
});

describe('the chart as drawn', () => {
  it('adding, changing or removing a study leaves the same candles in view, with Ichimoku drawing ahead or not (#13506)', async () => {
    await render();
    await addStudy('sma', 'Simple moving average');
    await addStudy('ema', 'Exponential moving average');
    await addStudy('ichimoku', 'Ichimoku Cloud');
    // Ichimoku's leading spans draw 26 bars past the last of the 240 bars.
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
});
