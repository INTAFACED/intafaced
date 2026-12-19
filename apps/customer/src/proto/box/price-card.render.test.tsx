// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { forgetCharts } from './price-chart';
import { getWorld } from './store';
import { closeBox, getUi, openBox, setQuery } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-11-25T04:35:00Z');
const HOUR = 3_600_000;
const SEEDED_AT = 100;
const STEP: Record<string, number> = { '1h': HOUR, '4h': 4 * HOUR, '1d': 24 * HOUR };
const barsFrom = (step: number, count: number, close: (i: number) => number) =>
  Array.from({ length: count }, (_, i) => ({
    openAt: new Date(Math.floor(NOW / step) * step - (count - 1 - i) * step).toISOString(),
    closePrice: String(close(i)),
  }));

const coin = (c: string, name: string) => ({
  coin: c,
  name,
  perp: `${c}-PERP`,
  spot: `${c}-USDC`,
  last: '60000',
  change: '0.025',
  volume: '5000000',
});
const day = (close: (i: number) => number) => ({
  bars: barsFrom(HOUR, 25, close),
  asOf: new Date(NOW).toISOString(),
  readAt: SEEDED_AT,
  test: true,
});

let asked: string[] = [];
let broken = false;
const answer = (input: RequestInfo | URL) => {
  const url = new URL(String(input), 'http://x');
  asked.push(url.pathname + url.search);
  if (url.pathname.endsWith('/tickers')) return Promise.resolve(Response.json({ value: {} }));
  if (!url.pathname.endsWith('/chart-candles') || broken) return Promise.resolve(new Response('{}', { status: 503 }));
  const value = barsFrom(STEP[url.searchParams.get('interval')!]!, Number(url.searchParams.get('limit')), (i) => 1000 + i);
  return Promise.resolve(Response.json({ value, asOf: new Date(NOW).toISOString(), test: true }));
};
const charts = () => asked.filter((a) => a.includes('chart'));
const tickers = () => asked.filter((a) => a.includes('tickers'));

let hidden = false;
const hide = (on: boolean) => {
  hidden = on;
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('the price card', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW });
    asked = [];
    broken = false;
    hidden = false;
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
    vi.stubGlobal('fetch', answer);
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    await act(() => vi.advanceTimersByTimeAsync(100));
    const w = getWorld();
    Object.assign(w, {
      ready: true,
      coins: [coin('BTC', 'Bitcoin'), coin('ETH', 'Ethereum')],
      positions: [],
      orders: [],
      held: {},
      days: { BTC: day((i) => 100 + i), ETH: day((i) => (i < 20 ? 200 : 300)) },
      readAt: SEEDED_AT,
    });
    forgetCharts();
    asked = [];
  });
  afterEach(() => {
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    delete (document as { visibilityState?: unknown }).visibilityState;
  });

  const find = (selector: string) => document.querySelector<HTMLElement>(`.bx-portal[data-open] ${selector}`);
  const press = async (init: KeyboardEventInit) => {
    const input = document.querySelector<HTMLInputElement>('.bx-act input, .bx input')!;
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));
    await act(() => vi.advanceTimersByTimeAsync(50));
  };
  const next = () => press({ key: ']', metaKey: true });
  const before = () => press({ key: '[', metaKey: true });
  const chosen = () => find('[data-bx="range"][aria-pressed="true"]')?.textContent;
  const show = async (text: string) => {
    act(() => openBox());
    act(() => setQuery(text));
    document.querySelector<HTMLInputElement>('.bx input')!.setSelectionRange(text.length, text.length);
    await act(() => vi.advanceTimersByTimeAsync(50));
  };
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const point = (type: string, clientX = 0) => {
    const plot = find('.bx-plot')!;
    plot.getBoundingClientRect = () => ({ left: 0, width: 240, top: 0, height: 100, right: 240, bottom: 100, x: 0, y: 0 }) as DOMRect;
    act(() => void plot.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX, relatedTarget: document.body })));
  };

  // Catches: a range key that does nothing, stops at the ends, or a choice that is lost with the next coin
  it('steps through four ranges both ways, wraps round, and keeps the choice for the next coin', async () => {
    await show('bitcoin');
    expect([...document.querySelectorAll('.bx [data-bx="range"]')].map((x) => x.textContent)).toEqual(['1D', '1W', '1M', '1Y']);
    const seen = [chosen()];
    for (let i = 0; i < 4; i += 1) {
      await next();
      seen.push(chosen());
    }
    expect(seen).toEqual(['1D', '1W', '1M', '1Y', '1D']);
    await before();
    expect(chosen()).toBe('1Y');
    act(() => setQuery('ethereum'));
    await pass(50);
    expect(chosen()).toBe('1Y');
    expect(find('[data-chart]')?.dataset.chart).toBe('year');
    expect(getUi().stack).toEqual([{ v: 'list' }]);
  });

  // Catches: the keys acting while another row is selected
  it('leaves the range alone when the price is not the selected row', async () => {
    await show('bitcoin');
    await press({ key: 'ArrowDown' });
    await next();
    expect(chosen()).toBe('1D');
  });

  // Catches: a range asked for again on every visit, or kept for ever
  it('asks for a range once in five minutes, and again after that', async () => {
    await show('bitcoin');
    expect(charts()).toEqual([]);
    await next();
    expect(charts()).toHaveLength(1);
    await before();
    await pass(200_000);
    await next();
    expect(charts()).toHaveLength(1);
    await before();
    asked = [];
    await pass(110_000);
    await next();
    expect(charts().filter((a) => a.includes('limit=168'))).toHaveLength(1);
  });

  // Catches: a failed chart given up at once, or asked for without end
  it('tries a failed chart once more, then says there is none', async () => {
    await show('bitcoin');
    broken = true;
    await next();
    await pass(9_000);
    expect(charts()).toHaveLength(2);
    expect(find('.bx-chart-none')?.textContent).toBe('No chart for this range');
  });

  // Catches: a grid line missing beside a price, or a fade that starts away from the line's highest point
  it('draws one grid line for each price at its side, and starts the fade at the top of the line', async () => {
    await show('bitcoin');
    const heights = (selector: string) =>
      [...document.querySelectorAll<HTMLElement>(`.bx ${selector}`)].map((x) => x.style.insetBlockStart);
    expect(heights('.bx-chart-back i').length).toBeGreaterThan(1);
    expect(heights('.bx-chart-back i')).toEqual(heights('.bx-chart-prices span'));
    const tops = find('.bx-chart-line')!
      .getAttribute('d')!
      .slice(1)
      .split('L')
      .map((at) => Number(at.split(' ')[1]));
    expect(find('.bx-chart-fade')!.style.getPropertyValue('--bx-peak')).toBe(`${Math.min(...tops)}%`);
  });

  // Catches: a pointer that shows no price, shows it beside the times, or loads something
  it('puts a line, a point and the nearest price with its time under the pointer, and the times back after it', async () => {
    await show('bitcoin');
    const times = find('.bx-chart-times')!.textContent;
    expect(find('.bx-chart-rule')).toBeNull();
    point('pointermove', 120);
    expect(find('.bx-chart-rule')).not.toBeNull();
    expect(find('.bx-chart-dot')).not.toBeNull();
    expect(find('.bx-chart-times')).toBeNull();
    expect(find('.bx-chart-at')!.textContent).toMatch(/^1\d\d\.00 \d\d:\d\d$/);
    point('pointerout');
    expect(find('.bx-chart-rule')).toBeNull();
    expect(find('.bx-chart-dot')).toBeNull();
    expect(find('.bx-chart-times')!.textContent).toBe(times);
    expect(charts()).toEqual([]);
  });

  // Catches: the wrong bar taken for the last close, its line in another range, or a label hanging off the chart
  it('marks the last daily close in the day range only, its label above the line when it lies low', async () => {
    await show('bitcoin');
    const line = find('.bx-chart-close')!;
    expect(line.getAttribute('stroke-dasharray')).toBeTruthy();
    expect(find('.bx-chart-close-label')!.textContent).toContain('119.00');
    expect(find('.bx-chart-close-label')!.dataset.above).toBeUndefined();
    act(() => setQuery('ethereum'));
    await pass(50);
    expect(find('.bx-chart-close-label')!.textContent).toContain('200.00');
    expect(find('.bx-chart-close-label')!.dataset.above).toBe('true');
    await next();
    expect(find('[data-chart="week"]')).not.toBeNull();
    expect(find('.bx-chart-close')).toBeNull();
    expect(find('.bx-chart-close-label')).toBeNull();
  });

  // Catches: an old price with no age, or an age that stands still
  it('says the age of a price older than a minute, renewed as minutes pass, the price unchanged', async () => {
    await show('bitcoin');
    const card = () => find('[aria-selected="true"].bx-pricecard')!.textContent!;
    expect(card()).not.toMatch(/ago/);
    await pass(61_000);
    expect(card()).toContain('1 minute ago');
    await pass(120_000);
    expect(card()).toContain('3 minutes ago');
    expect(card()).toContain('60,000.00');
  });

  // Catches: demo history shown as if it were real
  it('says that demo prices are TEST prices', async () => {
    await show('bitcoin');
    expect(find('[data-price-note]')!.textContent).toContain('TEST prices');
  });

  // Catches: Enter copying, ⌘C doing nothing, or a "copied" that never reached the clipboard
  it('copies the plain price with ⌘C and says so, and says when it could not', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    await show('bitcoin');
    await press({ key: 'c', metaKey: true });
    expect(writeText).toHaveBeenCalledWith('60000');
    expect(getUi().toasts.at(-1)?.title).toBe('Copied 60000');
    expect(getUi().toasts).toHaveLength(1);
    expect(getUi().open).toBe(false);
    act(() => openBox());
    expect(getUi().query).toBe('bitcoin');
    document.querySelector<HTMLInputElement>('.bx input')!.setSelectionRange(7, 7);
    writeText.mockImplementation(() => Promise.reject(new Error('refused')));
    await press({ key: 'c', metaKey: true });
    expect(getUi().toasts.at(-1)).toMatchObject({ title: 'Nothing was copied', tone: 'error' });
  });

  // Catches: prices asked for behind a hidden tab, or left old when it shows again
  it('asks for nothing while the page is hidden, and at once for old prices when it shows', async () => {
    await show('bitcoin');
    await pass(10_000);
    expect(tickers().length).toBeGreaterThan(0);
    asked = [];
    act(() => hide(true));
    await next();
    await pass(60_000);
    expect(asked).toEqual([]);
    act(() => hide(false));
    await pass(100);
    expect(tickers()).toHaveLength(1);
    expect(charts()).toHaveLength(1);
  });
});
