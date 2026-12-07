// @vitest-environment happy-dom
import { act, useEffect, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSaveOnChange } from './device-save';
import { useCentredBar, useChartStage, useMainSeriesBars, type StageChart, type StageTimeScale } from './chart-stage';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
let element: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  element = document.createElement('div');
  document.body.append(container, element);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  element.remove();
});

describe('useSaveOnChange', () => {
  it('skips the value just read, then writes each change and reports whether it held', () => {
    const writes: string[] = [];
    const saved: boolean[] = [];
    function Probe({ value, storeKey }: { value: string; storeKey: string }) {
      useSaveOnChange(
        value,
        storeKey,
        (k, v) => (writes.push(`${k}=${v}`), v !== 'bad'),
        (ok) => saved.push(ok),
      );
      return null;
    }
    act(() => root.render(<Probe value="a" storeKey="k" />));
    act(() => root.render(<Probe value="b" storeKey="k" />));
    act(() => root.render(<Probe value="bad" storeKey="k" />));
    expect(writes).toEqual(['k=b', 'k=bad']);
    expect(saved).toEqual([true, false]);
  });
});

describe('chart stage', () => {
  type FakeSeries = {
    name: string;
    setData(d: unknown[]): void;
    update(p: unknown): void;
    createPriceLine(): unknown;
    removePriceLine(): void;
  };
  function fakeChart(log: string[]) {
    let range: { from: number; to: number } | null = { from: 0, to: 40 };
    const scale: StageTimeScale = {
      fitContent: () => log.push('fit'),
      getVisibleLogicalRange: () => range,
      setVisibleLogicalRange: (next) => {
        range = next;
        log.push(`range:${next.from}-${next.to}`);
      },
      subscribeVisibleLogicalRangeChange: () => log.push('sub-range'),
      unsubscribeVisibleLogicalRangeChange: () => log.push('unsub-range'),
    };
    let n = 0;
    const chart: StageChart<FakeSeries> = {
      subscribeCrosshairMove: () => log.push('sub-move'),
      unsubscribeCrosshairMove: () => log.push('unsub-move'),
      timeScale: () => scale,
      addSeries: () => {
        n += 1;
        const name = `s${n}`;
        log.push(`add:${name}`);
        return {
          name,
          setData: (d) => log.push(`set:${name}:${d.length}`),
          update: () => log.push(`update:${name}`),
          createPriceLine: () => ({}),
          removePriceLine: () => undefined,
        };
      },
      removeSeries: (s) => log.push(`remove:${s.name}`),
      applyOptions: () => undefined,
      remove: () => log.push('remove-chart'),
    };
    return chart;
  }

  it('makes the chart once, a series per key with a host each, feeds bars, centres an asked bar, and reports null on leaving', async () => {
    const log: string[] = [];
    const hosts: Array<string | null> = [];
    const chart = fakeChart(log);
    /** A part drawn on the chart, as a drawing or a study is: it lets go of the chart when the page goes. */
    function Part() {
      useEffect(() => () => void log.push('part-lets-go'), []);
      return null;
    }
    function Probe({ kind, bars, focus }: { kind: string; bars: Array<{ t: number }>; focus: { index: number; nonce: number } | null }) {
      const el = useRef<HTMLDivElement>(element);
      const stage = useChartStage<string, StageChart<FakeSeries>, FakeSeries, string>(el, {
        load: () => Promise.resolve('lib'),
        create: () => chart,
        onCrosshairMove: () => undefined,
        onVisibleRangeChange: () => undefined,
        series: () => ({ definition: kind, options: {} }),
        seriesKey: kind,
        host: (_l, _c, s) => `host:${s.name}`,
        onHost: (h) => hosts.push(h),
      });
      useMainSeriesBars(stage.chart, stage.main, stage.host, bars, {
        key: kind,
        fitKey: 'market',
        plan: (before) => (before ? { kind: 'update', from: before.length - 1 } : { kind: 'reset' }),
        points: () => ({ points: bars.map((b) => b.t), report: null }),
      });
      useCentredBar(stage.chart, focus, (index) => index);
      return <Part />;
    }
    const bars = [{ t: 1 }, { t: 2 }];
    act(() => root.render(<Probe kind="candles" bars={bars} focus={null} />));
    await act(async () => {
      await Promise.resolve();
    });
    act(() => root.render(<Probe kind="candles" bars={[...bars, { t: 3 }]} focus={null} />));
    act(() => root.render(<Probe kind="line" bars={[...bars, { t: 3 }]} focus={{ index: 50, nonce: 1 }} />));
    await act(async () => root.unmount());
    root = createRoot(container);
    expect(hosts).toEqual([null, 'host:s1', 'host:s2', null]);
    expect(log).toEqual([
      'sub-move',
      'sub-range',
      'add:s1',
      'set:s1:2',
      'fit',
      'update:s1',
      'update:s1',
      'remove:s1',
      'add:s2',
      // A new series in the same commit: its bars are set before the view is centred, and the new host updates them once more.
      'set:s2:3',
      'range:30-70',
      'update:s2',
      'unsub-move',
      'unsub-range',
      // The chart goes after the parts drawn on it, or the library throws "Object is disposed".
      'part-lets-go',
      'remove-chart',
    ]);
  });
});
