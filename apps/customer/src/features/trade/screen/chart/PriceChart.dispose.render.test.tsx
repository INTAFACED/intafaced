// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChartHost } from '../../../charts';

vi.mock('../../vendor/lightweight-charts.standalone.production.js', () => ({}));
import { PriceChart } from './PriceChart';
import { inheritedStyle } from '../../../../shared/inherited-style.fixtures';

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

const win = window as { LightweightCharts?: unknown };
let removed = false;
const lateCalls: string[] = [];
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
