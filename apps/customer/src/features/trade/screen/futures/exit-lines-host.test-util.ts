import type { ChartOrderHost } from '../../../charts';

const fake = <T>(part: Partial<T>): T => part as T;
type Chart = ChartOrderHost['chart'];
type Pane = ReturnType<Chart['panes']>[number];

export function fakeHost(applied: Record<string, unknown>[] = []): ChartOrderHost {
  const stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  document.body.append(stage);
  const timeScale = fake<ReturnType<Chart['timeScale']>>({
    subscribeVisibleLogicalRangeChange: () => undefined,
    unsubscribeVisibleLogicalRangeChange: () => undefined,
  });
  const chart = fake<Chart>({
    timeScale: () => timeScale,
    subscribeCrosshairMove: () => undefined,
    unsubscribeCrosshairMove: () => undefined,
    panes: () => [fake<Pane>({ paneIndex: () => 0, getHeight: () => 2400 })],
  });
  const main = fake<ChartOrderHost['main']>({
    priceToCoordinate: (price: number) => 4000 - price,
    coordinateToPrice: (y: number) => 4000 - y,
    getPane: () => ({ paneIndex: () => 0, getHeight: () => 2400, getSeries: () => [] }),
    priceScale: () => ({ width: () => 60 }),
    applyOptions: (options: Record<string, unknown>) => void applied.push(options),
    createPriceLine: (options: Record<string, unknown>) => options,
    removePriceLine: () => undefined,
    attachPrimitive: () => undefined,
    detachPrimitive: () => undefined,
  });
  return { chart, main, element, tickSize: '0.1' };
}
