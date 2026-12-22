// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Candle } from '../../../../data/types';
import { useOlderCandles, type DraggedChart } from './older-candles';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const M = 60_000;
const bars = (from: number, to: number): Candle[] =>
  Array.from({ length: to - from }, (_, i) => ({ t: (from + i) * M, o: '1', h: '1', l: '1', c: String(from + i), v: '1', filled: false }));
const FIRST = 100;
let floor: number;

let drawn: readonly Candle[];
let range: { from: number; to: number };
let drawnAt: number;
let tell: (range: { from: number; to: number }) => void;
let asked: string[];
let answer: 'ok' | 'fail';
let seen: ReturnType<typeof useOlderCandles>;
let host: DraggedChart;
let root: Root;
let box: HTMLDivElement;

const read = async (before: string) => {
  asked.push(before);
  if (answer === 'fail') return { ok: false as const, reason: 'unreachable' as const, message: 'TEST down' };
  const end = Date.parse(before) / M;
  const value = bars(Math.max(floor, end - 720), end).map((b) => ({
    openAt: new Date(b.t).toISOString(),
    openPrice: b.o,
    highPrice: b.h,
    lowPrice: b.l,
    closePrice: b.c,
    baseVolume: b.v,
  }));
  return { ok: true as const, data: { value } };
};
let fillsView: boolean;
function Probe({ recent, chartKey }: { recent: Candle[]; chartKey: string }) {
  seen = useOlderCandles({ host, recent, chartKey, interval: '1m', fillsView, read });
  drawn = seen.bars ?? [];
  return null;
}
const draw = (recent: Candle[], chartKey = 'BTC:1m') => act(async () => root.render(<Probe recent={recent} chartKey={chartKey} />));
const view = (from: number, to: number) =>
  act(async () => {
    range = { from, to };
    drawnAt = drawn.length;
    tell(range);
  });
const press = () => act(async () => void host.element.dispatchEvent(new Event('pointerdown')));
const minutes = () => drawn.map((b) => b.t / M);
const whole = (from: number, to: number) => expect(minutes()).toEqual(bars(from, to).map((b) => b.t / M));

beforeEach(() => {
  asked = [];
  answer = 'ok';
  fillsView = true;
  floor = FIRST;
  range = { from: 140, to: 246 };
  drawn = [];
  drawnAt = 240;
  tell = () => undefined;
  const timeScale = {
    getVisibleLogicalRange: () => ({ from: range.from + drawn.length - drawnAt, to: range.to + drawn.length - drawnAt }),
    subscribeVisibleLogicalRangeChange: (handler: typeof tell) => void (tell = handler),
    unsubscribeVisibleLogicalRangeChange: () => undefined,
  };
  host = {
    element: document.createElement('div'),
    chart: { timeScale: () => timeScale },
    main: {
      dataByIndex: (index: number) => {
        const bar = index < 0 ? undefined : drawn[Math.min(index, drawn.length - 1)];
        return bar ? { time: bar.t / 1000 } : null;
      },
    },
  };
  box = document.createElement('div');
  root = createRoot(box);
});
afterEach(() => act(() => root.unmount()));

describe('older candles on the desk chart', () => {
  it('reads nothing until the person moves the chart', async () => {
    await draw(bars(1760, 2000));
    await view(0, 246);
    expect(asked).toEqual([]);
    expect(seen).toMatchObject({ state: 'idle', readBack: false });
  });

  // Catches: a chart wider than its first candles opening with its start side blank until the person drags it.
  it('a view that starts before the first candle fills itself, page after page, and stops where the venue ends', async () => {
    await draw(bars(1760, 2000));
    await view(-160, 246);
    expect(asked.map((iso) => Date.parse(iso) / M)).toEqual([1760]);
    whole(1040, 2000);
    expect(seen).toMatchObject({ state: 'idle', atStart: false });
    await view(-1000, 966);
    whole(FIRST, 2000);
    expect(seen).toMatchObject({ state: 'ended', atStart: false });
    const reads = asked.length;
    await view(-1001, 965);
    expect(asked).toHaveLength(reads);
  });

  // Catches: trade-price candles joined on the left of a chart that draws the mark price, a jump that never happened; both are well-formed candles.
  it('a chart drawing another price than these candles reads none of them to fill its view', async () => {
    fillsView = false;
    await draw(bars(1760, 2000));
    await view(-160, 246);
    expect(asked).toEqual([]);
  });

  it('a drag back reads page after page until the venue has no more, then says so and asks no more', async () => {
    await draw(bars(1760, 2000));
    await press();
    for (let drags = 0; drags < 6; drags += 1) await view(-3, 90);
    expect(asked.map((iso) => Date.parse(iso) / M)).toEqual([1760, 1040, 320, 100]);
    whole(FIRST, 2000);
    expect(seen).toMatchObject({ state: 'ended', atStart: true, behind: true });
    await view(1800, 1906);
    expect(seen).toMatchObject({ atStart: false, behind: false });
  });

  it('J-charts-desk-01 #4 a view key on the plot moves it as a drag does: panned back to the oldest candle, the page before it is read', async () => {
    await draw(bars(1760, 2000));
    await act(async () => void host.element.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' })));
    await view(-3, 90);
    expect(asked.map((iso) => Date.parse(iso) / M)).toEqual([1760]);
    whole(1040, 2000);
    expect(seen).toMatchObject({ state: 'idle', readBack: true });
  });

  it('keeps every candle between the older ones and the polled window as it moves on', async () => {
    await draw(bars(1760, 2000));
    await press();
    await view(-3, 90);
    await draw(bars(1761, 2001));
    await draw(bars(1765, 2005));
    whole(1040, 2005);
  });

  it('starts again on another interval, and after a sleep longer than the polled window', async () => {
    await draw(bars(1760, 2000));
    await press();
    await view(-3, 90);
    await draw(bars(5000, 5240));
    whole(4280, 5240);
    await view(860, 966);
    await draw(bars(1760, 2000), 'BTC:5m');
    whole(1760, 2000);
    expect(asked).toHaveLength(2);
  });

  it('a refused read says so, and is not asked again at once', async () => {
    answer = 'fail';
    await draw(bars(1760, 2000));
    await press();
    await view(-3, 90);
    await view(-4, 89);
    expect(seen.state).toBe('failed');
    expect(asked).toHaveLength(1);
  });

  describe('J-charts-desk-01 #5 go to date: reads back until the date is on the chart', () => {
    const REACH_PAGES = 10;
    type Reach = { kind: string; bars?: readonly Candle[]; oldest?: number };
    const reach = async (minute: number) => {
      const go = (seen as { reach?: (at: number) => Promise<Reach> }).reach;
      expect(typeof go, 'the desk chart reads back to a date').toBe('function');
      let out: Reach = { kind: 'none' };
      await act(async () => void (out = await go!(minute * M)));
      return out as Reach;
    };

    it('a date already on the chart reads nothing', async () => {
      await draw(bars(1760, 2000));
      expect(await reach(1800)).toMatchObject({ kind: 'reached' });
      expect(asked).toEqual([]);
    });

    it('a date before the chart reads page after page until it is on the chart, and keeps every candle', async () => {
      await draw(bars(1760, 2000));
      const out = await reach(500);
      expect(asked.map((iso) => Date.parse(iso) / M)).toEqual([1760, 1040]);
      expect(out.kind).toBe('reached');
      expect(out.bars?.map((b) => b.t / M)).toEqual(bars(320, 2000).map((b) => b.t / M));
      whole(320, 2000);
      expect(seen.state).toBe('idle');
    });

    it('a date before the venue’s first candle says there is no data that far back, naming the first candle', async () => {
      await draw(bars(1760, 2000));
      expect(await reach(10)).toEqual({ kind: 'ended', oldest: FIRST * M });
      whole(FIRST, 2000);
      expect(seen.state).toBe('ended');
      expect(await reach(10)).toEqual({ kind: 'ended', oldest: FIRST * M });
      expect(asked).toHaveLength(4);
    });

    it('stops after a set number of pages and says how far back the chart now starts', async () => {
      floor = Number.NEGATIVE_INFINITY;
      await draw(bars(100_000, 100_240));
      const out = await reach(1);
      expect(asked).toHaveLength(REACH_PAGES);
      expect(out).toEqual({ kind: 'too-far', oldest: (100_000 - REACH_PAGES * 720) * M });
      whole(100_000 - REACH_PAGES * 720, 100_240);
    });

    it('a failed read says so and keeps the chart as it was', async () => {
      answer = 'fail';
      await draw(bars(1760, 2000));
      expect(await reach(500)).toEqual({ kind: 'failed' });
      whole(1760, 2000);
      expect(seen.state).toBe('failed');
    });
  });
});
