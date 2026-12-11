// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DESK_FIRST_SCRIPT, FIRST_VIEW } from './desk-first';

const html = document.documentElement;

const MARKETS = {
  value: [
    { symbol: 'BTC-USDC', kind: 'spot', tickSize: '1' },
    { symbol: 'BTC-PERP', kind: 'perpetual', tickSize: '0.1' },
    { symbol: 'ETH-PERP', kind: 'perpetual', tickSize: '0.01' },
  ],
};
const CANDLE = { openAt: '2026-12-11T00:00:00.000Z', openPrice: '60000', highPrice: '60123.4', lowPrice: '59876.5', closePrice: '60001.2' };

/** The venue's two public reads, answered ('refused': a 503); each address the script asked for is kept. */
function venue(answers: { markets?: unknown; candles?: unknown } = {}) {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      asked.push(url);
      const body = url.startsWith('/api/v1/venue/chart-markets') ? (answers.markets ?? MARKETS) : (answers.candles ?? { value: [CANDLE] });
      return body === 'refused' ? new Response('{}', { status: 503 }) : new Response(JSON.stringify(body), { status: 200 });
    }),
  );
  return asked;
}

/** Runs the script as the browser would, in the head of a page whose body holds an empty #root, at a phone's width or not. */
function open(path: string, phone = true) {
  history.replaceState(null, '', path);
  html.removeAttribute('data-boot');
  document.getElementById('desk-first')?.remove();
  document.getElementById('desk-first-look')?.remove();
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: phone && query === '(max-width: 47.99rem)' }));
  document.body.innerHTML = '<div id="root"></div>';
  new Function(DESK_FIRST_SCRIPT)();
  return document.getElementById('root')!;
}
const frame = () => document.getElementById('desk-first');
const look = () => document.getElementById('desk-first-look');
const shown = (field: string) => frame()?.querySelector(`[data-f="${field}"]`)?.getAttribute('data-v') ?? null;
/** One of the script's looks at the page (CHECK_MS). */
const check = () => vi.advanceTimersByTimeAsync(100);
const DESK =
  '<div class="pd-frame pd-phone" data-testid="perps-frame" data-tab="chart"><div data-testid="venue-chart"><span data-testid="pc-ohlc">O <b></b></span></div></div>';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  html.removeAttribute('data-boot');
  frame()?.remove();
  look()?.remove();
  localStorage.clear();
});

describe("the desk's first view (desk-first.ts)", () => {
  it('holds no words, roles or test ids a page selector could find twice, and takes no press', () => {
    const holder = document.createElement('div');
    holder.innerHTML = FIRST_VIEW.html;
    const view = holder.firstElementChild!;
    expect(holder.children).toHaveLength(1);
    expect(view.id).toBe('desk-first');
    expect(view.getAttribute('aria-hidden')).toBe('true');
    expect(view.hasAttribute('inert')).toBe(true);
    expect(view.textContent!.trim()).toBe('');
    expect(view.querySelectorAll('[id], [role], [data-testid], a, button, input, img')).toHaveLength(0);
    expect(FIRST_VIEW.css).toMatch(/#desk-first\{[^}]*pointer-events: none/);
  });

  it('goes on the page before the body at a phone width on the desk, and nowhere else', () => {
    venue();
    for (const path of ['/trade/futures', '/trade/perps']) {
      open(path);
      expect(html.getAttribute('data-boot'), path).toBe('desk');
      expect(frame()?.nextElementSibling, path).toBe(document.body);
      expect(look()?.textContent, path).toBe(FIRST_VIEW.css);
    }
    for (const [path, phone] of [
      ['/trade/futures', false],
      ['/trade/spot', true],
      ['/home', true],
    ] as const) {
      open(path, phone);
      expect(html.hasAttribute('data-boot'), path).toBe(false);
      expect(frame(), path).toBeNull();
      expect(look(), path).toBeNull();
    }
  });

  it("draws the market and its newest candle's prices from the venue's public reads, with no token or cookie", async () => {
    const asked = venue();
    open('/trade/futures');
    await vi.waitFor(() => expect(frame()!.hasAttribute('data-ready')).toBe(true));
    expect(asked).toEqual(['/api/v1/venue/chart-markets', '/api/v1/venue/chart-candles?symbol=BTC-PERP&interval=5m&limit=1']);
    expect(vi.mocked(fetch).mock.calls.every(([, init]) => (init as RequestInit).credentials === 'omit')).toBe(true);
    expect([shown('symbol'), shown('open'), shown('high'), shown('low'), shown('close')]).toEqual([
      'BTC-PERP',
      '60,000.0',
      '60,123.4',
      '59,876.5',
      '60,001.2',
    ]);
  });

  it('opens on the market the address names when the venue lists it', async () => {
    const asked = venue();
    open('/trade/futures?symbol=ETH-PERP');
    await vi.waitFor(() => expect(frame()!.hasAttribute('data-ready')).toBe(true));
    expect(asked[1]).toContain('symbol=ETH-PERP');
    expect(shown('close')).toBe('60,001.20');
  });

  it('stays a frame with no figures when a read fails, and is never marked ready', async () => {
    venue({ candles: 'refused' });
    open('/trade/futures');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await check();
    expect(html.getAttribute('data-boot')).toBe('desk');
    expect(frame()!.hasAttribute('data-ready')).toBe(false);
    expect(shown('close')).toBeNull();
  });

  it("leaves once the app's own chart shows its live price, and not before", async () => {
    venue();
    const root = open('/trade/futures');
    root.innerHTML = DESK;
    await check();
    expect(html.getAttribute('data-boot')).toBe('desk');
    root.querySelector('b')!.textContent = '60,000.0';
    await check();
    expect(html.hasAttribute('data-boot')).toBe(false);
    expect(frame()).toBeNull();
    expect(look()).toBeNull();
  });

  it("leaves when the app's desk opens on a part that is not the chart, or 1.5 s after the app's desk is drawn", async () => {
    venue();
    let root = open('/trade/futures');
    root.innerHTML = DESK.replace('data-tab="chart"', 'data-tab="order"');
    await check();
    expect(frame()).toBeNull();
    root = open('/trade/futures');
    root.innerHTML = DESK;
    await vi.advanceTimersByTimeAsync(1000);
    expect(html.getAttribute('data-boot')).toBe('desk');
    await vi.advanceTimersByTimeAsync(700);
    expect(frame()).toBeNull();
  });

  it('leaves on an error the app shows, an error event, the address changing, and after its time cap', async () => {
    venue();
    let root = open('/trade/futures');
    root.innerHTML = '<p role="alert">Layout not drawable</p>';
    await check();
    expect(frame()).toBeNull();
    open('/trade/futures');
    window.dispatchEvent(new Event('error'));
    expect(frame()).toBeNull();
    open('/trade/futures');
    history.replaceState(null, '', '/home');
    await check();
    expect(frame()).toBeNull();
    root = open('/trade/futures');
    root.innerHTML = '<div class="loading">Opening room…</div>';
    await vi.advanceTimersByTimeAsync(9999);
    expect(html.getAttribute('data-boot')).toBe('desk');
    await vi.advanceTimersByTimeAsync(1);
    expect(frame()).toBeNull();
  });
});
