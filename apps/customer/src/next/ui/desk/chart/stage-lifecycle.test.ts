// @vitest-environment happy-dom
import { act, createElement as h, type ContextType } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Candle, Known, Live, Market, Plug, Quote } from '../../../plug.ts';
import { Engine, Shell } from '../core.tsx';
import { HandsContext, type Hands } from '../parts.ts';
import { Chart } from './Chart.tsx';
import { DrawMenu } from './Draw.tsx';
import { Feed } from './feed.ts';
import './own-studies.ts';
import { Stage, type Ears, type Setup } from './stage.ts';

const partial = <T>(fields: Partial<T>): T => fields as T;

class StubPath2D {
  rect(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
}

function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  return partial<CanvasRenderingContext2D>({
    canvas,
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    setLineDash: vi.fn(),
    measureText: (s: string) => partial<TextMetrics>({ width: s.length * 7 }),
    createLinearGradient: () => partial<CanvasGradient>({ addColorStop: vi.fn() }),
  });
}

function makeLive<T>(initial: Known<T>): Live<T> & { set(next: Known<T>): void; listeners(): number } {
  let value = initial;
  const subs = new Set<() => void>();
  return {
    read: () => value,
    watch(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    set(next) {
      value = next;
      for (const fn of subs) fn();
    },
    listeners: () => subs.size,
  };
}

function makeCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  const ctx = fakeContext(c);
  vi.spyOn(c, 'getContext').mockReturnValue(ctx);
  return c;
}

function makeHost(): HTMLDivElement {
  const host = document.createElement('div');
  Object.defineProperty(host, 'clientWidth', { value: 640, configurable: true });
  Object.defineProperty(host, 'clientHeight', { value: 320, configurable: true });
  vi.spyOn(host, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 640,
    bottom: 320,
    width: 640,
    height: 320,
    toJSON: () => ({}),
  });
  return host;
}

// Catches: Remove all skipping the last drawing on Undo, and Undo in one chart also removing what was drawn in another of the same coin (#20552).
// Stage alone cannot check how the menu saves drawings, nor how charts share them.
it('goes one step at a time from the Draw menu and the keyboard, in whichever chart of the coin it is pressed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('Path2D', StubPath2D);
  const save = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: save });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return fakeContext(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320);
  const ready = vi.spyOn(Stage.prototype, 'showReady');
  const at = Date.UTC(2026, 11, 20);
  const live = <T>(value: T) => makeLive<T>({ is: 'known', value, at });
  const market = (base: string) => partial<Market>({ id: base + '-PERP', base, priceStep: () => '0.01', sizeStep: '0.001' });
  const [m, other] = [market('ETH'), market('BTC')];
  const plug = partial<Plug>({
    who: live({ as: 'visitor' as const, name: null, blocked: null }),
    markets: live([m, other]),
    candles: () => Object.assign(live([{ t: at, o: 100, h: 105, l: 98, c: 102, v: 10 }]), { older: async () => false }),
    quote: () => live(partial<Quote>({ mark: '102' })),
    book: () => live({ bids: [], asks: [], spread: '0', mid: '102' }),
    positions: live([]),
    orders: live([]),
    fills: live([]),
  });
  const tell = vi.fn();
  const shell = partial<ContextType<typeof Shell>>({ tell, market: m.id, settings: { volume: false, rail: false, levels: true } });
  const hands = partial<Hands>({ held: live(null) });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    const chart = h(HandsContext, { value: hands }, h(Chart, { m }), h(Chart, { m }), h(Chart, { m: other }));
    act(() => root.render(h(Engine, { value: plug }, h(Shell, { value: shell }, chart))));
    const [stage, beside, apart] = [...new Set(ready.mock.contexts as Stage[])] as [Stage, Stage, Stage];
    act(() => stage.level('100'));
    // The bar over a drawing comes with the first one, and the desk brings the menus once it stands.
    await act(async () => void (await Promise.all([import('./Drawn'), DrawMenu.prefetch()])));
    const first = stage.drawings;
    act(() => host.querySelector<HTMLButtonElement>('[aria-label="Copy"]')!.click());
    const both = stage.drawings;
    expect(both).toHaveLength(2);

    // happy-dom has no popovers. Send the toggle the browser sends to Draw.
    const panel = host.querySelector<HTMLElement>('[aria-label="Draw"] + [popover]')!;
    const toggle = (newState: string) => panel.dispatchEvent(Object.assign(new Event('toggle'), { newState }));
    panel.hidePopover = () => void toggle('closed');
    const choose = (name: string) => {
      act(() => void toggle('open'));
      act(() => [...panel.querySelectorAll('button')].find((b) => b.textContent.startsWith(name))!.click());
    };
    const canvases = host.querySelectorAll('canvas[role="application"]');
    const key = (mod: KeyboardEventInit, chart = 0) =>
      act(() => void canvases[chart]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, ...mod })));
    // The list of what is drawn takes its files in the first time the menu opens.
    await act(async () => void toggle('open'));
    act(() => void toggle('closed'));
    save.mockClear();
    choose('Remove all');
    expect(document.activeElement).toBe(canvases[0]);
    expect(stage.drawings).toEqual([]);
    expect(save).toHaveBeenCalledOnce();
    choose('Undo');
    expect(stage.drawings).toEqual(both);
    expect(stage.picked.read()).toBeNull();
    for (const mod of [{ ctrlKey: true }, { metaKey: true }]) {
      key({ ...mod, shiftKey: true });
      expect(stage.drawings).toEqual([]);
      act(() => stage.dropAll());
      key(mod);
      expect(stage.drawings).toEqual(both);
    }
    key({ metaKey: true });
    expect(stage.drawings).toEqual(first);

    act(() => apart.level('50'));
    const elsewhere = apart.drawings;
    act(() => beside.level('101'));
    const drawn = beside.drawings;
    expect(stage.drawings).toBe(drawn);
    // What changes nothing is no step.
    act(() => beside.alter(first[0]!.id, {}));
    key({ ctrlKey: true });
    for (const s of [stage, beside]) expect(s.drawings).toEqual(first);
    key({ ctrlKey: true, shiftKey: true }, 1);
    for (const s of [stage, beside]) expect(s.drawings).toEqual(drawn);
    act(() => stage.dropAll());
    key({ ctrlKey: true }, 1);
    for (const s of [stage, beside]) expect(s.drawings).toEqual(drawn);
    expect(apart.drawings).toBe(elsewhere);
    // Its candles aren't drawn yet: Undo works there all the same, instead of going to the desk's layout.
    key({ ctrlKey: true }, 2);
    expect(apart.drawings).toEqual([]);
    key({ ctrlKey: true }, 2);
    for (const s of [stage, beside]) expect(s.drawings).toEqual(drawn);

    // Catches #20567: after using a drawing button the next Undo reached the layout.
    // Send it to the real focus, including when the pressed button has gone away.
    const plot = canvases[1]!.closest('.chart')!;
    const press = (selector: string) => {
      const button = plot.querySelector<HTMLButtonElement>(selector)!;
      button.focus();
      act(() => button.click());
    };
    const undo = (mod: KeyboardEventInit) => {
      const e = new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', bubbles: true, cancelable: true, ...mod });
      act(() => void document.activeElement!.dispatchEvent(e));
      return e.defaultPrevented;
    };
    act(() => beside.level('110'));
    const withLevel = beside.drawings;
    press('.picked .swatches button:not(.on)');
    const coloured = beside.drawings;
    expect(coloured).not.toEqual(withLevel);
    expect(undo({ ctrlKey: true, isComposing: true })).toBe(false);
    expect(undo({ ctrlKey: true, altKey: true })).toBe(false);
    expect(beside.drawings).toEqual(coloured);
    expect(undo({ ctrlKey: true })).toBe(true);
    expect(beside.drawings).toEqual(withLevel);
    expect(undo({ metaKey: true, shiftKey: true })).toBe(true);
    expect(beside.drawings).toEqual(coloured);

    press('.picked [aria-label="Words"]');
    const note = plot.querySelector<HTMLInputElement>('.note')!;
    note.focus();
    expect(undo({ ctrlKey: true })).toBe(false);
    expect(beside.drawings).toEqual(coloured);
    act(() => void note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(document.activeElement).toBe(canvases[1]);
    // From any button of the chart it is the chart's: an interval is pressed there, and undone from there.
    plot.querySelector<HTMLButtonElement>('[aria-label="Draw"]')!.focus();
    expect(undo({ ctrlKey: true })).toBe(true);
    expect(beside.drawings).toEqual(withLevel);
    expect(undo({ ctrlKey: true, key: 'y', code: 'KeyY' })).toBe(true);
    expect(beside.drawings).toEqual(coloured);

    press('.picked [aria-label="Remove"]');
    expect(beside.drawings).toEqual(drawn);
    expect(document.activeElement).toBe(canvases[1]);
    expect(undo({ metaKey: true })).toBe(true);
    expect(beside.drawings).toEqual(coloured);
    expect(undo({ ctrlKey: true, shiftKey: true })).toBe(true);
    expect(beside.drawings).toEqual(drawn);
    expect(tell).toHaveBeenLastCalledWith('Redo · Level removed');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe('Stage pause/resume lifecycle', () => {
  beforeEach(() => {
    vi.stubGlobal('Path2D', StubPath2D);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // Catches: a frame of empty chart after the candles have arrived, or a late answer drawing on a replacement chart.
  it('draws cached candles and levels with the controls, leaving pending answers and ticks in the shared loop', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const bar = (c: number) => ({ t: at, o: c - 1, h: c + 1, l: c - 2, c, v: 10 });
    const btc = makeLive<readonly Candle[]>(said([bar(100)]));
    const eth = makeLive<readonly Candle[]>({ is: 'loading' });
    const plug = partial<Plug>({
      candles: (id) => Object.assign(id === 'BTC-PERP' ? btc : eth, { older: async () => false }),
      quote: (id) => makeLive(said(partial<Quote>({ mark: id === 'BTC-PERP' ? '100' : '20' }))),
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '20' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'log', volume: false, mine: true, studies: [], vs: [] };
    const press = vi.fn();
    const ears = partial<Ears>({ hands: partial<Hands>({ held: makeLive(said(null)), press }), still: true });
    const open = (base: string) => {
      const host = makeHost();
      const sheets = [makeCanvas(), makeCanvas(), makeCanvas()];
      host.append(...sheets);
      const market = partial<Market>({ id: base + '-PERP', base, priceStep: () => '0.01', sizeStep: '0.001' });
      const stage = new Stage(host, sheets, plug, market, setup, ears);
      const live = sheets[1]!.getContext('2d')!;
      stage.draw([{ id: 'line', shape: 'level', at: [{ t: at, p: base === 'BTC' ? 99 : 19 }] }]);
      stage.showReady();
      return { stage, live, host };
    };
    const first = open('BTC');
    expect(first.stage.reading.read().candle?.c).toBe(100);
    expect(first.live.fill).toHaveBeenCalled();
    first.stage.end();
    const next = open('ETH');
    try {
      expect(next.stage.reading.read().candle).toBeNull();
      btc.set(said([bar(101)]));
      expect(next.live.fill).not.toHaveBeenCalled();
      eth.set(said([bar(20)]));
      expect(next.live.fill).not.toHaveBeenCalled();
      next.stage.frame(performance.now());
      expect(next.stage.reading.read().candle?.c).toBe(20);
      expect(next.live.fill).toHaveBeenCalled();
      expect(next.stage.shows()[1]).toBeLessThan(30);
      expect(vi.mocked(next.live.fillText).mock.calls.map(([text]) => text)).toContain('19.00');
      const painted = vi.mocked(next.live.fill).mock.calls.length;
      eth.set(said([bar(21)]));
      expect(next.live.fill).toHaveBeenCalledTimes(painted);
      next.stage.frame(performance.now() + 16);
      expect(next.stage.reading.read().candle?.c).toBe(21);
      // Catches: stale chart figures on a corrected candle. Ordinary ticks change the close or volume and mask this.
      let corrected = bar(21);
      for (const correction of [{ h: 24 }, { l: 17 }, { o: 19 }]) {
        corrected = { ...corrected, ...correction };
        eth.set(said([corrected]));
        next.stage.frame(performance.now() + 32);
        expect(next.stage.reading.read().candle).toMatchObject(corrected);
      }
      expect([btc.listeners(), eth.listeners()]).toEqual([0, 1]);
      next.host.setPointerCapture = vi.fn();
      const send = (type: string) =>
        next.host.lastElementChild!.dispatchEvent(
          new PointerEvent(type, { pointerId: 1, button: 0, clientX: 120, clientY: 90, bubbles: true }),
        );
      send('pointerdown');
      send('pointercancel');
      send('pointerup');
      expect(next.host.setPointerCapture).toHaveBeenCalledOnce();
      expect(press).not.toHaveBeenCalled();
    } finally {
      next.stage.end();
    }
    expect([btc.listeners(), eth.listeners()]).toEqual([0, 0]);
  });

  // Catches: an older correction was lost when the penultimate bar still had the same identity.
  it.each(['1m', '3m'])('redraws corrected history and keeps ordinary %s ticks incremental', (iv) => {
    const at = Date.UTC(2026, 11, 20);
    const rows = Array.from({ length: 6 }, (_, i) => ({ t: at + i * 60_000, o: 10, h: 11, l: 9, c: 10, v: 1 }));
    const said = (value: Candle[]): Known<readonly Candle[]> => ({ is: 'known', value, at });
    const live = makeLive(said(rows));
    const plug = partial<Plug>({ candles: () => Object.assign(live, { older: async () => false }) });
    const changed = vi.fn();
    const feed = new Feed(plug, 'BTC-PERP', iv, changed);
    try {
      const original = feed.whole;
      const fixed = rows.map((bar, i) => (i === 1 ? { ...bar, h: 16 } : bar));
      live.set(said(fixed));
      expect(feed.list[iv === '1m' ? 1 : 0]?.h).toBe(16);
      expect(feed.whole).toBeGreaterThan(original);
      expect(changed).toHaveBeenLastCalledWith(true);
      const after = feed.whole;
      live.set(said(fixed.map((bar, i) => (i === 5 ? { ...bar, c: 11 } : bar))));
      expect(feed.list.at(-1)?.c).toBe(11);
      expect(feed.whole).toBe(after);
      expect(changed).toHaveBeenLastCalledWith(false);
    } finally {
      feed.end();
    }
  });

  // Catches: an empty chart until Latest was pressed. The day chart stood partly in the days to come, and a smaller interval began there.
  it('shows candles after a smaller interval and after a list that begins later, wherever the view stood', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const bars = (every: number, n: number): Candle[] =>
      Array.from({ length: n }, (_, i) => ({ t: at - (n - 1 - i) * every, o: 100, h: 102, l: 99, c: 101, v: 5 }));
    const [day, minute] = [makeLive<readonly Candle[]>(said(bars(86_400_000, 300))), makeLive<readonly Candle[]>(said(bars(60_000, 500)))];
    const plug = partial<Plug>({
      candles: (_, step) => Object.assign(step === '1d' ? day : minute, { older: async () => false }),
      quote: () => makeLive(said(partial<Quote>({ mark: '101', last: '101' }))),
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '101' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.01', sizeStep: '0.001' });
    const setup: Setup = { iv: '1d', style: 'candles', scale: 'linear', volume: false, mine: true, studies: [], vs: [] };
    const ears = partial<Ears>({ hands: partial<Hands>({ held: makeLive(said(null)) }), still: true });
    class Looked extends Stage {
      /** The moments at its left side and in its middle. */
      get left(): number {
        return this.timeOf(0);
      }
      get middle(): number {
        return this.timeOf(this.X / 2);
      }
      pullsTo(to: { lo: number; hi: number }): void {
        this.manual = to;
      }
    }
    const stage = new Looked(makeHost(), [makeCanvas(), makeCanvas(), makeCanvas()], plug, market, setup, ears);
    try {
      stage.frame(10);
      stage.slide(-5_000);
      stage.frame(20);
      expect(stage.middle).toBeGreaterThan(at);
      expect(stage.left).toBeLessThan(at);
      stage.change({ ...setup, iv: '1m' });
      stage.frame(30);
      expect(stage.left).toBeLessThan(at);
      stage.slide(-5_000);
      stage.frame(40);
      minute.set(said(bars(60_000, 120)));
      stage.frame(50);
      expect(stage.left).toBeLessThan(at);
      // Pulled up or down as well: some of 99 to 102 is always in the picture.
      for (const pulled of [
        { lo: 300, hi: 340 },
        { lo: 20, hi: 60 },
      ]) {
        stage.pullsTo(pulled);
        stage.frame(60);
        const [lo, hi] = stage.shows();
        expect(lo).toBeLessThan(102);
        expect(hi).toBeGreaterThan(99);
      }
    } finally {
      stage.end();
    }
  });

  // Catches: an empty 15m chart still quotes the hour, including its moving average after a late answer (#20183).
  it('only reads the chosen interval while loading, reversing, and recovering from an empty answer', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const bars = (minutes: number, first: number): Candle[] => [
      { t: at - minutes * 60_000, o: first, h: first, l: first, c: first, v: 5 },
      { t: at, o: first, h: 111, l: first, c: 110, v: 10 },
    ];
    const hour = makeLive<readonly Candle[]>(said(bars(60, 100)));
    const quarter = makeLive<readonly Candle[]>({ is: 'loading' });
    const plug = partial<Plug>({
      candles: (_, step) => Object.assign(step === '1h' ? hour : quarter, { older: async () => false }),
      quote: () => makeLive(said(partial<Quote>({ mark: '110', last: '110' }))),
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '110' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.01', sizeStep: '0.001' });
    const average = { key: 'ma2', id: 'sma', p: [2] };
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [average], vs: [] };
    const ears = partial<Ears>({ hands: partial<Hands>({ held: makeLive(said(null)) }), still: true });
    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()];
    const stage = new Stage(makeHost(), sheets, plug, market, setup, ears);
    try {
      stage.frame(10);
      expect(stage.reading.read().candle?.o).toBe(100);
      expect(stage.values(average, 1)[0]?.value).toBe(105);
      const clears = sheets.map((s) => vi.mocked(s.getContext('2d')!.clearRect).mockClear());
      stage.change({ ...setup, iv: '15m' });
      expect(stage.reading.read().candle).toBeNull();
      for (const clear of clears) expect(clear).toHaveBeenCalled();
      stage.showReady();
      expect(stage.reading.read().candle).toBeNull();
      stage.frame(20);
      expect(stage.state.read().is).toBe('loading');
      expect(stage.reading.read().candle).toBeNull();
      expect(stage.values(average, 1)).toEqual([]);
      quarter.set({ is: 'unknown', why: 'Offline' });
      stage.frame(30);
      expect(stage.state.read().why).toBe('Offline');
      expect(stage.reading.read().candle).toBeNull();
      quarter.set(said([]));
      stage.frame(40);
      expect(stage.state.read().is).toBe('known');
      expect(stage.reading.read().candle).toBeNull();

      stage.change(setup);
      expect(quarter.listeners()).toBe(0);
      quarter.set(said(bars(15, 108)));
      stage.frame(50);
      expect(stage.reading.read().candle?.o).toBe(100);
      // Same timestamp, close and volume, but a different open and different history.
      stage.change({ ...setup, iv: '15m' });
      stage.showReady();
      expect(stage.reading.read().candle?.o).toBe(108);
      stage.frame(60);
      expect(stage.reading.read().candle?.o).toBe(108);
      expect(stage.values(average, 1)[0]?.value).toBe(109);
      expect([hour.listeners(), quarter.listeners()]).toEqual([0, 1]);
    } finally {
      stage.end();
    }
    expect([hour.listeners(), quarter.listeners()]).toEqual([0, 0]);
  });

  // Catches: sixteen charts with indicators that draw all their candles again with every price, and a strip whose newest figure leaves its scale unseen.
  it('draws only the newest piece of an indicator with a new price, and all of it once its strip has to reach further', () => {
    const at = Date.UTC(2026, 11, 20),
      said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const past: Candle[] = Array.from({ length: 30 }, (_, i) => {
      const c = 100 + (i % 2);
      return { t: at + i * 3_600_000, o: c, h: 130, l: 70, c, v: 5 };
    });
    const now = (c: number): readonly Candle[] => [...past.slice(0, -1), { ...past.at(-1)!, c }];
    const candles = makeLive<readonly Candle[]>(said(past));
    const plug = partial<Plug>({
      candles: () => Object.assign(candles, { older: async () => false }),
      quote: () => makeLive(said(partial<Quote>({ mark: '101', last: '101' }))),
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '101' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.01', sizeStep: '0.001' }),
      average = { key: 'ma', id: 'sma', p: [4] },
      change = { key: 'roc', id: 'roc', p: [1] };
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [average, change], vs: [] };
    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()],
      stage = new Stage(
        makeHost(),
        sheets,
        plug,
        market,
        setup,
        partial<Ears>({ hands: partial<Hands>({ held: makeLive(said(null)) }), still: true }),
      );
    try {
      let t = 0;
      while (stage.frame((t += 16)) && t < 5_000);
      const [below, above] = sheets.map((s) => vi.mocked(s.getContext('2d')!.clearRect).mockClear());
      candles.set(said(now(100.5)));
      stage.frame((t += 16));
      expect(above).toHaveBeenCalled();
      expect(below).not.toHaveBeenCalled();
      expect(stage.values(average, 29)[0]?.value).toBe((100 + 101 + 100 + 100.5) / 4);
      candles.set(said(now(120)));
      stage.frame((t += 16));
      expect(below).toHaveBeenCalled();
      expect(stage.values(change, 29)[0]?.value).toBe(100 * (120 / 100 - 1));
    } finally {
      stage.end();
    }
  });

  it('replaces pre-pause candles on resume even without a change() call when the new Feed has whole === 1', () => {
    const host = makeHost();
    const hour = 3_600_000;
    const baseT = Date.UTC(2026, 11, 20, 0, 0, 0);
    const oldCandles: Candle[] = [
      { t: baseT, o: 100, h: 105, l: 98, c: 102, v: 10 },
      { t: baseT + hour, o: 102, h: 106, l: 101, c: 104, v: 12 },
    ];
    const newCandles: Candle[] = [
      { t: baseT + hour, o: 102, h: 106, l: 101, c: 104, v: 12 },
      { t: baseT + 2 * hour, o: 104, h: 112, l: 103, c: 110, v: 20 },
      { t: baseT + 3 * hour, o: 110, h: 125, l: 109, c: 123, v: 30 },
    ];

    const candlesLive = makeLive<readonly Candle[]>({ is: 'known', value: oldCandles, at: baseT + hour });
    const quoteLive = makeLive<Quote>({
      is: 'known',
      value: partial<Quote>({ mark: '104', last: '104', change24h: '0' }),
      at: baseT + hour,
    });
    const positionsLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const ordersLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const fillsLive = makeLive({ is: 'known', value: [], at: baseT + hour });
    const heldLive = makeLive({ is: 'known', value: null, at: baseT + hour });
    const bookLive = makeLive({ is: 'known', value: { bids: [], asks: [], spread: '0', mid: '104' }, at: baseT + hour });

    const plug = partial<Plug>({
      candles: () => Object.assign(candlesLive, { older: async () => false }),
      quote: () => quoteLive,
      book: () => bookLive,
      positions: positionsLive,
      orders: ordersLive,
      fills: fillsLive,
    });

    const market = partial<Market>({
      id: 'ETH-PERP',
      base: 'ETH',
      quote: 'USDC',
      priceStep: () => '0.01',
      sizeStep: '0.001',
    });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const ears: Ears = {
      hands: partial<Hands>({ held: heldLive, press: vi.fn() }),
      say: vi.fn(),
      menu: vi.fn(),
      drawn: vi.fn(),
      tool: vi.fn(),
      write: vi.fn(),
      beside: () => true,
      still: true,
    };

    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()] as const;
    const stage = new Stage(host, sheets, plug, market, setup, ears);
    try {
      stage.frame(100);
      expect(stage.reading.read().candle?.c).toBe(104);
      expect(candlesLive.listeners()).toBe(1);
      expect(quoteLive.listeners()).toBe(1);

      // Pause while hidden in <Activity>: all live subscriptions must detach.
      stage.pause();
      expect(candlesLive.listeners()).toBe(0);
      expect(quoteLive.listeners()).toBe(0);
      expect(bookLive.listeners()).toBe(0);
      expect(positionsLive.listeners()).toBe(0);
      expect(ordersLive.listeners()).toBe(0);
      expect(fillsLive.listeners()).toBe(0);

      // Candles advance while hidden (new Feed on resume will also start with whole === 1).
      candlesLive.set({ is: 'known', value: newCandles, at: baseT + 3 * hour });
      quoteLive.set({ is: 'known', value: partial<Quote>({ mark: '123', last: '123', change24h: '0' }), at: baseT + 3 * hour });

      // Deferred side-chart resume WITHOUT calling change(): must adopt the new candle array immediately.
      stage.resume();
      stage.frame(200);
      expect(stage.reading.read().candle?.c).toBe(123);
      expect(stage.reading.read().candle?.t).toBe(baseT + 3 * hour);
      expect(candlesLive.listeners()).toBe(1);
    } finally {
      stage.end();
    }
  });

  // Catches: a desk that never rests, because each new price kept every chart drawing for 0.7 s for a glow that nobody could see (#19078).
  it('shows a new price in the next frame and rests once the candle stands there', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const quoted = (mark: string) => said(partial<Quote>({ mark, last: mark, change24h: '0' }));
    const quote = makeLive<Quote>(quoted('104'));
    const candles = makeLive<readonly Candle[]>(said([{ t: at, o: 100, h: 110, l: 98, c: 104, v: 10 }]));
    const plug = partial<Plug>({
      candles: () => Object.assign(candles, { older: async () => false }),
      quote: () => quote,
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '104' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', priceStep: () => '0.01', sizeStep: '0.001' });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const does = { say: vi.fn(), menu: vi.fn(), drawn: vi.fn(), tool: vi.fn(), write: vi.fn() };
    const ears: Ears = { hands: partial<Hands>({ held: makeLive(said(null)), press: vi.fn() }), ...does, still: false };
    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()] as const;
    const stage = new Stage(makeHost(), sheets, plug, market, setup, ears);
    try {
      let now = 100;
      const untilRest = (): number => {
        const from = now;
        while (stage.frame((now += 16)) && now - from < 5_000);
        return now - from;
      };
      untilRest();
      const live = sheets[1].getContext('2d')!;
      vi.mocked(live.fillText).mockClear();
      quote.set(quoted('104.5'));
      stage.frame((now += 16));
      expect(vi.mocked(live.fillText).mock.calls.map(([words]) => words)).toContain('104.50');
      expect(untilRest()).toBeLessThan(400);

      // While typing, every chart still shows the trade, without drawing intermediate prices behind Search.
      const search = document.createElement('dialog');
      search.className = 'window ink';
      const input = document.createElement('input');
      search.append(input);
      document.body.append(search);
      try {
        search.showModal();
        input.focus();
        for (const last of ['105.25', '102.75']) {
          vi.mocked(live.fillText).mockClear();
          quote.set(quoted(last));
          expect(stage.frame((now += 16))).toBe(false);
          expect(vi.mocked(live.fillText).mock.calls.map(([words]) => words)).toContain(last);
        }
      } finally {
        search.close();
        search.remove();
      }
      quote.set(quoted('104'));
      expect(stage.frame((now += 16))).toBe(true);
    } finally {
      stage.end();
    }
  });

  it('clears pending stop-move confirmation state on pause so no phantom mark lingers after resume', () => {
    const host = makeHost();
    const baseT = Date.UTC(2026, 11, 20, 0, 0, 0);
    const candlesLive = makeLive<readonly Candle[]>({
      is: 'known',
      value: [{ t: baseT, o: 100, h: 105, l: 98, c: 102, v: 10 }],
      at: baseT,
    });
    const quoteLive = makeLive<Quote>({ is: 'known', value: partial<Quote>({ mark: '102', last: '102', change24h: '0' }), at: baseT });
    const plug = partial<Plug>({
      candles: () => Object.assign(candlesLive, { older: async () => false }),
      quote: () => quoteLive,
      book: () => makeLive({ is: 'known', value: { bids: [], asks: [], spread: '0', mid: '102' }, at: baseT }),
      positions: makeLive({ is: 'known', value: [], at: baseT }),
      orders: makeLive({ is: 'known', value: [], at: baseT }),
      fills: makeLive({ is: 'known', value: [], at: baseT }),
    });
    const market = partial<Market>({
      id: 'ETH-PERP',
      base: 'ETH',
      quote: 'USDC',
      priceStep: () => '0.01',
      sizeStep: '0.001',
    });
    const setup: Setup = { iv: '1h', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const ears: Ears = {
      hands: partial<Hands>({ held: makeLive({ is: 'known', value: null, at: baseT }), press: vi.fn() }),
      say: vi.fn(),
      menu: vi.fn(),
      drawn: vi.fn(),
      tool: vi.fn(),
      write: vi.fn(),
      still: true,
    };
    const stage = new Stage(host, [makeCanvas(), makeCanvas(), makeCanvas()] as const, plug, market, setup, ears);
    try {
      const hand = Reflect.get(stage, 'money') as object;
      Reflect.set(hand, 'asked', { mark: { key: 'stop', kind: 'stop', value: '95' }, to: '94', as: 'stop' });
      stage.answered(true);
      stage.pause();
      expect(Reflect.get(hand, 'asked')).toBeNull();
    } finally {
      stage.end();
    }
  });

  // Catches: live price easing clearing and redrawing the entire live canvas and all axis ticks on every frame instead of only the moving strip.
  it('repaints only the moving candle strip, last line and price pill on steady ticks, falling back cleanly on full redraws', () => {
    const at = Date.UTC(2026, 11, 20);
    const said = <T>(value: T): Known<T> => ({ is: 'known', value, at });
    const bars: Candle[] = Array.from({ length: 40 }, (_, i) => ({
      t: at + i * 60_000,
      o: 100,
      h: 120,
      l: 80,
      c: 100,
      v: 10,
    }));
    const quote = makeLive<Quote>(said(partial<Quote>({ mark: '100', last: '100', change24h: '0' })));
    const candles = makeLive<readonly Candle[]>(said(bars));
    const plug = partial<Plug>({
      candles: () => Object.assign(candles, { older: async () => false }),
      quote: () => quote,
      book: () => makeLive(said({ bids: [], asks: [], spread: '0', mid: '100' })),
      positions: makeLive(said([])),
      orders: makeLive(said([])),
      fills: makeLive(said([])),
    });
    const market = partial<Market>({ id: 'ETH-PERP', base: 'ETH', quote: 'USDC', priceStep: () => '0.01', sizeStep: '0.001' });
    const setup: Setup = { iv: '1m', style: 'candles', scale: 'linear', volume: true, mine: true, studies: [], vs: [] };
    const ears: Ears = {
      hands: partial<Hands>({ held: makeLive(said(null)), press: vi.fn() }),
      say: vi.fn(),
      menu: vi.fn(),
      drawn: vi.fn(),
      tool: vi.fn(),
      write: vi.fn(),
      still: true,
    };
    const sheets = [makeCanvas(), makeCanvas(), makeCanvas()] as const;
    const stage = new Stage(makeHost(), sheets, plug, market, setup, ears);
    try {
      stage.frame(100);
      const live = sheets[1].getContext('2d')!;
      const clears = vi.mocked(live.clearRect);
      const texts = vi.mocked(live.fillText);
      clears.mockClear();
      texts.mockClear();

      // Tiny steady price tick inside existing range: must use dirty-strip path, never full-sheet clearRect(0, 0, 640, 320).
      quote.set(said(partial<Quote>({ mark: '100.25', last: '100.25', change24h: '0' })));
      stage.frame(116);
      const fullClears = clears.mock.calls.filter(([x, y, w, h]) => x === 0 && y === 0 && w >= 640 && h >= 320);
      expect(fullClears).toHaveLength(0);
      const clearedArea = clears.mock.calls.reduce((sum, [, , w, h]) => sum + w * h, 0);
      expect(clearedArea).toBeGreaterThan(0);
      expect(clearedArea).toBeLessThan(640 * 320 * 0.2);
      expect(texts.mock.calls.map(([word]) => word)).toContain('100.25');

      // Large jump that expands the Y range must cleanly fall back to a full live sheet clear.
      clears.mockClear();
      quote.set(said(partial<Quote>({ mark: '140', last: '140', change24h: '0' })));
      stage.frame(132);
      expect(clears.mock.calls.some(([x, y, w, h]) => x === 0 && y === 0 && w >= 640 && h >= 320)).toBe(true);
    } finally {
      stage.end();
    }
  });
});
