// @vitest-environment happy-dom
// Changing the perp desk's market or interval takes the chart away while the parts drawn on it (the orders on the chart,
// the studies, the drawings) take theirs off in the same commit (intafaced issue 12198). The library throws "Object is
// disposed" from its next frame when a line, an option or a primitive reaches a chart already removed, and that throw
// escapes every caller. Here the chart is a recording stand-in: no part's call may reach it after `remove()`, and it is
// still removed.
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChartHost } from '../../charts/chart-host';

vi.mock('../../../features/trade/vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import { inheritedStyle } from '../../../shared/inherited-style.fixtures';

const TOKENS = [
  '--lit-page',
  '--lit-text-2',
  '--lit-line',
  '--lit-line-strong',
  '--market-up',
  '--market-down',
  '--market-vol-up',
  '--market-vol-down',
  '--lit-text-1',
  '--lit-study-1',
  '--lit-study-2',
  '--lit-study-3',
];

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const win: { LightweightCharts?: unknown } = window;
let removed = false;
const lateCalls: string[] = [];
/** A stand-in for any library object: every call after the chart's `remove()` is recorded as late. */
function stand(path: string): unknown {
  const fn = () => undefined;
  return new Proxy(fn, {
    get: (_t, key) => (key === 'then' ? undefined : stand(`${path}.${String(key)}`)),
    apply: () => {
      if (removed) lateCalls.push(path);
      return stand(`${path}()`);
    },
  });
}
const chartApi = new Proxy(
  {},
  {
    get: (_t, key) => {
      if (key === 'then') return undefined;
      if (key === 'remove')
        return () => {
          removed = true;
        };
      return stand(`chart.${String(key)}`);
    },
  },
);

/** A part drawn on the chart from outside, as the desk's orders on the chart are: its cleanup takes its line off. */
function OrderLine({ host }: { host: ChartHost | null }) {
  useEffect(() => {
    if (!host) return;
    const line = host.main.createPriceLine({ price: 1 });
    host.main.applyOptions({ autoscaleInfoProvider: () => null });
    return () => {
      host.main.removePriceLine(line);
      host.main.applyOptions({ autoscaleInfoProvider: undefined });
    };
  }, [host]);
  return null;
}

let setShown: (shown: boolean) => void = () => undefined;
/** The perp desk's shape (PerpsChart): the chart while it has candles, and the parts given its host only then. */
function Desk() {
  const [shown, show] = useState(true);
  const [host, setHost] = useState<ChartHost | null>(null);
  setShown = show;
  return (
    <>
      {shown ? (
        <PriceChart
          candles={[]}
          mode="candles"
          interval="1h"
          resetKey="BTC-PERP:1h"
          tickSize="0.01"
          orderLines={[]}
          fills={[]}
          timeZone="UTC"
          labels={{
            buy: 'Buy',
            sell: 'Sell',
            open: 'O',
            high: 'H',
            low: 'L',
            close: 'C',
            change: 'Change',
            volume: 'Vol',
            chart: 'TEST chart',
          }}
          onHost={setHost}
          symbol="BTC-PERP"
        />
      ) : null}
      <OrderLine host={shown ? host : null} />
    </>
  );
}

let mountPoint: HTMLDivElement;
let root: Root | null = null;
beforeAll(() => {
  vi.spyOn(window, 'getComputedStyle').mockImplementation(inheritedStyle);
});
afterAll(() => {
  vi.restoreAllMocks();
});
beforeEach(() => {
  removed = false;
  lateCalls.length = 0;
  win.LightweightCharts = {
    createChart: () => chartApi,
    CandlestickSeries: {},
    LineSeries: {},
    HistogramSeries: {},
    createSeriesMarkers: () => stand('markers'),
  };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  mountPoint.remove();
  delete win.LightweightCharts;
});

describe('the trade chart goes only after the parts drawn on it (intafaced issue 12198)', () => {
  it('a market or interval change removes the chart, and no part reaches it once removed', async () => {
    mountPoint = document.createElement('div');
    // The chart draws only once its colour tokens read; any value will do for the stand-in.
    for (const token of TOKENS) mountPoint.style.setProperty(token, 'test');
    document.body.append(mountPoint);
    root = createRoot(mountPoint);
    const mounted = root;
    await act(async () => mounted.render(<Desk />));
    await act(async () => {
      await vi.dynamicImportSettled();
    });
    expect(removed, 'the chart is drawn').toBe(false);
    await act(async () => setShown(false));
    expect(removed, 'the chart is removed').toBe(true);
    expect(lateCalls, 'calls that reached the chart after it was removed').toEqual([]);
  });
});
