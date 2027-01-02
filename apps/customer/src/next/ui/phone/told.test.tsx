// @vitest-environment happy-dom
/** The beta's Feedback button beside what a sheet of the phone begins with, measured in a real browser. TEST figures. */
import { readFileSync } from 'node:fs';
import { act, type JSX, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { preprocessCSS, resolveConfig } from 'vite';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { BROWSER_HOOK_TIMEOUT, BROWSER_TEST_TIMEOUT, launchTestBrowser } from '../../../../tests/real-app/test-browser.mjs';
import { Feedback } from '../../base/feedback.tsx';
import { still } from '../../base/known.ts';
import type { Market, Plug, Quote } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { Times } from '../columns/times.tsx';
import { CoinSlim } from './coin.tsx';
import { Top } from './forms.tsx';

vi.mock('./candles.tsx', () => ({ PhoneCandles: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
// The button asks the page once, when its file is read.
vi.hoisted(() => {
  document.documentElement.dataset['feedback'] = '';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

const partial = <T,>(some: Partial<T>): T => some as T;
const known = <T,>(value: T) => ({ is: 'known', value, at: Date.now() }) as const;
const btc = partial<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', group: 'crypto', main: 'BTC-PERP', markets: ['BTC-PERP'] });
const quote = still(known(partial<Quote>({ mark: '123456.7', change24h: '1.0559' })));
const plug = partial<Plug>({
  markets: still(
    known([partial<Market>({ id: 'BTC-PERP', base: 'BTC', name: 'Bitcoin', quote: 'USDC', kind: 'perp', priceStep: () => '0.1' })]),
  ),
  holdings: still(known([])),
  account: still<never>({ is: 'loading' }),
  positions: still(known([])),
  orders: still(known([])),
  dangers: still(known([])),
  trades: still(known([])),
  holds: still(known([])),
  fills: still(known([])),
  events: still(known([])),
  past: still(known([])),
  quotes: still(known({})),
  quote: () => quote,
  lately: still(known({})),
  daily: partial<MarketsPart>({ assets: still(known([btc])), asset: () => still(known(btc)) }),
});

// This document has no letters to load.
if (!document.fonts) Object.defineProperty(document, 'fonts', { configurable: true, value: { load: () => Promise.resolve([]) } });
let chrome: Awaited<ReturnType<typeof launchTestBrowser>>, css: string;
beforeAll(async () => {
  const file = `${import.meta.dirname}/phone.css`,
    config = await resolveConfig({ configFile: false }, 'build');
  css = (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
  chrome = await launchTestBrowser();
}, BROWSER_HOOK_TIMEOUT);
afterAll(async () => {
  await chrome?.browser?.close();
  vi.unstubAllGlobals();
});

/** What the app draws, as the browser gets it. */
function drawn(what: ReactNode): string {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    times = new Times(plug, false);
  act(() => root.render(<HouseIs.Provider value={partial<House>({ plug, times })}>{what}</HouseIs.Provider>));
  const html = box.innerHTML;
  act(() => root.unmount());
  times.close();
  box.remove();
  return html;
}
const head = (
  <div className="sh-head">
    <Feedback />
    <button type="button" className="sh-x" />
  </div>
);

// Catches: the price in the order sheet under the Feedback button, where neither could be read (#23030).
it.for<[string, JSX.Element]>([
  [
    'the order sheet',
    <div key="o" className="sh on">
      {head}
      <div className="sh-in">
        <div className="sh-body">
          <Top face={<i className="face" />} name="Short Ethereum" sub="You earn when it falls" market="BTC-PERP" />
        </div>
      </div>
    </div>,
  ],
  [
    'a coin’s page once it is scrolled',
    <div key="s" className="sh on">
      <div className="sh-slim on">
        <CoinSlim id="BTC" />
      </div>
      {head}
      <div style={{ height: 200 }} />
    </div>,
  ],
])(
  'name, price, change, Feedback and the cross stand free of each other on %s',
  { timeout: BROWSER_TEST_TIMEOUT },
  async ([, what], ctx) => {
    if (!chrome.browser) return ctx.skip(chrome.why);
    const page = await chrome.browser.newPage();
    await page.setContent(
      `<!doctype html><html data-feedback=""><style>*{box-sizing:border-box;margin:0}button{border:0}${css}</style><body><div class="ph">${drawn(what)}</div></body></html>`,
    );
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const seen = await page.evaluate(() => {
        const all = [...document.querySelectorAll('.sh :is(b, small, .sh-slim > span, .feedback, .sh-x)')].filter(
            (e) => e.textContent || e.matches('.sh-x'),
          ),
          at = all.map((e) => {
            const words = document.createRange();
            words.selectNodeContents(e);
            const r = (e.matches('button') ? e : words).getBoundingClientRect(),
              more = e.matches('.feedback') ? 8 : 0;
            return {
              is: e.textContent || 'cross',
              l: r.left,
              r: r.right,
              t: r.top - more,
              b: r.bottom + more,
              cut: !e.matches('button') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0,
            };
          });
        return {
          names: at.map((x) => x.is),
          bad: at.flatMap((x, i) => [
            ...(x.cut || x.l < 0 || x.r > innerWidth ? [`${x.is} is cut`] : []),
            ...at.slice(i + 1).flatMap((y) => (x.l < y.r && y.l < x.r && x.t < y.b && y.t < x.b ? [`${x.is} on ${y.is}`] : [])),
          ]),
          high: at.filter((x) => x.is === 'Feedback' || x.is === 'cross').map((x) => x.b - x.t),
        };
      });
      expect(seen.names.join(' ')).toMatch(/123,456\.7.*105\.59%/);
      expect(seen.names).toEqual(expect.arrayContaining(['Feedback', 'cross']));
      expect(seen.bad, `${width} wide`).toEqual([]);
      for (const high of seen.high) expect(high).toBeGreaterThanOrEqual(44);
    }
    await page.close();
  },
);
