// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CandleCountdown, type CountdownHost } from './CandleCountdown';
import { countdownWords, useReadClock } from './candle-countdown';
import { ChartLookContext, DEFAULT_CHART_LOOK, type ChartLook } from './chart-look';
import type { Candle } from '../../../data/types';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPEN = Date.parse('2026-12-03T08:05:00Z');
const BAR: Candle = { t: OPEN, o: '60000', h: '60000', l: '60000', c: '60000', v: '0', filled: true };
interface Painted {
  paneViews(): Array<{ renderer(): { draw(): void } }>;
}

let box: HTMLDivElement;
let root: Root;
let attached: Painted[];
let calls: number;
let y: number | null;
let scaleWidth: number;
let orders: number[];
let labelled: boolean;
let chartHost: CountdownHost;

beforeEach(() => {
  vi.useFakeTimers({ now: OPEN + 28_000 });
  attached = [];
  calls = 0;
  y = 100;
  scaleWidth = 64;
  orders = [];
  labelled = true;
  box = document.createElement('div');
  const stage = document.createElement('div');
  const element = document.createElement('div');
  stage.append(element);
  const mount = document.createElement('div');
  box.append(stage, mount);
  document.body.append(box);
  const counted = <T,>(answer: () => T) => (calls++, answer());
  chartHost = {
    element,
    chart: {
      panes: () => counted(() => [{ paneIndex: () => 0, getHeight: () => 300, getSeries: () => [chartHost.main] }]),
      timeScale: () => counted(() => ({ getVisibleLogicalRange: () => ({ from: 0, to: 5.5 }) })),
    },
    main: {
      attachPrimitive: (p) => counted(() => void attached.push(p as Painted)),
      detachPrimitive: (p) => counted(() => void attached.splice(attached.indexOf(p as Painted), 1)),
      priceScale: () => ({ width: () => scaleWidth }),
      dataByIndex: () => ({ close: 60_000 }),
      priceToCoordinate: (price) => (price === 60_000 ? y : price),
      options: () => ({ visible: true, lastValueVisible: labelled }),
      priceLines: () => orders.map((price) => ({ options: () => ({ price, axisLabelVisible: true }) })),
      getPane: () => ({ paneIndex: () => 0 }),
    },
  };
  root = createRoot(mount);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
});

const draw = (patch: Partial<ChartLook>, pinned = false) =>
  act(() =>
    root.render(
      <ChartLookContext.Provider value={{ ...DEFAULT_CHART_LOOK, ...patch }}>
        <CandleCountdown host={chartHost} bars={[BAR]} interval="5m" offsetMs={0} pinned={pinned} />
      </ChartLookContext.Provider>,
    ),
  );
const shown = () => box.querySelector<HTMLElement>('[data-testid="candle-countdown"]');
const paint = () => attached[0]!.paneViews()[0]!.renderer().draw();

describe('the countdown under the price label', () => {
  it('is its own setting: with the price label off it takes the label’s own place, on the last price (#13058)', () => {
    labelled = false;
    draw({ countdown: true, mainPriceLabel: false });
    expect(shown()!.hidden).toBe(false);
    expect(shown()!.textContent).toBe('04:32');
    expect(shown()!.style.insetBlockStart).toBe('91.51px');
    draw({ countdown: true, mainMarkers: false });
    expect(shown()!.hidden).toBe(false);
    expect(shown()!.style.insetBlockStart).toBe('91.51px');
  });

  it('on, shows the time left under the label, as wide as the price scale, for a candle with no trades too', () => {
    draw({ countdown: true });
    expect(shown()!.textContent).toBe('04:32');
    expect(shown()!.getAttribute('aria-label')).toBe('Candle closes in 04:32');
    expect(shown()!.hidden).toBe(false);
    expect(shown()!.style.insetBlockStart).toBe('108.5px');
    expect(shown()!.style.inlineSize).toBe('64px');
    draw({});
    expect(shown()).toBeNull();
    expect(attached).toHaveLength(0);
  });

  it('moves with the chart’s own paint, stays inside the pane at its foot, and hides with the label', () => {
    draw({ countdown: true });
    y = 290;
    paint();
    expect(shown()!.style.insetBlockStart).toBe('283px');
    y = 320;
    paint();
    expect(shown()!.hidden).toBe(true);
    y = 100;
    scaleWidth = 0;
    paint();
    expect(shown()!.hidden).toBe(true);
  });

  // Catches: the countdown gone, or drawn outside the plot, once zoom or a drag takes the newest price out of view; types don't see a place, and no other case pins it.
  it('pinned, stays under the latest price’s label at the scale’s edge with that price out of view (#15306)', () => {
    labelled = false;
    y = 320;
    draw({ countdown: true }, true);
    expect(shown()!.hidden).toBe(false);
    expect(shown()!.style.insetBlockStart).toBe('283.01px');
    y = -40;
    paint();
    expect(shown()!.hidden).toBe(false);
    expect(shown()!.style.insetBlockStart).toBe('17px');
  });

  it('keeps its place under the price label with an order’s price there too, which the chart’s stack moves below it', () => {
    orders = [105, 95];
    draw({ countdown: true });
    expect(shown()!.style.insetBlockStart).toBe('108.5px');
  });

  // Catches: a countdown ticking from when it was drawn, which shows each second up to a second late; types don't see when a timer fires.
  it('turns as the second turns, not a second after it was drawn', () => {
    vi.setSystemTime(OPEN + 28_900);
    draw({ countdown: true });
    expect(shown()!.textContent).toBe('04:32');
    act(() => void vi.advanceTimersByTime(100));
    expect(shown()!.textContent).toBe('04:31');
    act(() => void vi.advanceTimersByTime(1_000));
    expect(shown()!.textContent).toBe('04:30');
  });

  it('its clock redraws it alone: ten seconds on, the chart has had no call', () => {
    draw({ countdown: true });
    const before = calls;
    act(() => void vi.advanceTimersByTime(10_000));
    expect(shown()!.textContent).toBe('04:22');
    expect(shown()!.hidden).toBe(false);
    expect(calls).toBe(before);
  });
});

describe('the countdown on the trading desk', () => {
  // Catches: a time left written like a time of day, or one with its unit wrong past an hour or a day; every other case reads the clock form.
  it.each([
    [35, '0m 35s'],
    [275, '4m 35s'],
    [3_600, '1h 0m'],
    [12_299, '3h 24m'],
    [223_200, '2d 14h'],
  ])('says %i seconds as %s', (seconds, words) => expect(countdownWords(seconds)).toBe(words));
});

describe('the clock the candles are read by', () => {
  it('is the stamp of the read that arrived soonest after it', () => {
    let offset = 0;
    const Reader = ({ asOf }: { asOf: string | null }) => ((offset = useReadClock(asOf)), null);
    const read = (asOf: string | null) => act(() => root.render(<Reader asOf={asOf} />));
    const stamp = (ms: number) => new Date(Date.now() + ms).toISOString();
    read(null);
    expect(offset).toBe(0);
    read(stamp(-4_000));
    expect(offset).toBe(-4_000);
    read(stamp(2_000));
    expect(offset).toBe(2_000);
    read(stamp(1_500));
    expect(offset).toBe(2_000);
  });
});
