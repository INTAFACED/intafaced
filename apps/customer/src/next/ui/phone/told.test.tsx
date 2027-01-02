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
import { Head } from '../columns/pieces.tsx';
import { Times } from '../columns/times.tsx';
import { CoinSlim } from './coin.tsx';
import { Top } from './forms.tsx';
import { Lead } from './room-lead.tsx';
import { Over } from '../over/index.tsx';
import { TillHead } from '../rooms/till/head.tsx';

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
let chrome: Awaited<ReturnType<typeof launchTestBrowser>>, css: string, all: string;
beforeAll(async () => {
  const config = await resolveConfig({ configFile: false }, 'build'),
    read = async (name: string) => {
      const file = `${import.meta.dirname}/${name}`;
      return (await preprocessCSS(readFileSync(file, 'utf8'), file, config)).code;
    };
  css = await read('phone.css');
  all =
    (
      await Promise.all(['../glass/glass.css', '../press.css', '../glass/primary.css', '../rooms/rooms.css', '../over/over.css'].map(read))
    ).join('\n') + css;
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

const sheet = (starts: ReactNode): JSX.Element => (
  <div className="sh on">
    {head}
    <div className="sh-in">
      <div className="sh-body">{starts}</div>
    </div>
  </div>
);
const LONG = 'Lo que pagaste a la tienda de la esquina con dinero que ganaste operando';

// Catches: the price in the order sheet under the Feedback button, where neither could be read (#23030), and then the amount that arrived (#23187).
it.for<[string, JSX.Element, RegExp]>([
  [
    'the order sheet',
    sheet(<Top face={<i className="face" />} name="Short Ethereum" sub="You earn when it falls" market="BTC-PERP" />),
    /123,456\.7.*105\.59%/,
  ],
  [
    'what arrived in the wallet',
    sheet(
      <Head
        face={<i className="face" />}
        name="Arrived in your wallet"
        sub="$500.00 left trading, including the $1.00 fee"
        figure="$1,234,499.00"
        more="02:37"
      />,
    ),
    /\$1,234,499\.00 02:37/,
  ],
  [
    'a review',
    sheet(
      <div className="sure">
        <div className="s-head">
          <i className="face" />
          <span>
            <b>{LONG}</b>
            <small>Revisar orden</small>
          </span>
        </div>
      </div>,
    ),
    /Revisar orden/,
  ],
  [
    'a page with a long title and a button at its end',
    sheet(
      <>
        <Head name={LONG} sub={LONG} figure="$1,234,499.00" />
        <button type="button" style={{ display: 'block', width: '100%' }}>
          Review
        </button>
      </>,
    ),
    /\$1,234,499\.00.*Review/,
  ],
  [
    'a page that starts with a button',
    sheet(
      <button type="button" style={{ display: 'block', width: '100%' }}>
        Review
      </button>,
    ),
    /Review/,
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
    /123,456\.7.*105\.59%/,
  ],
])('Feedback and the cross cover no figure, word or button on %s', { timeout: BROWSER_TEST_TIMEOUT }, async ([, what, shows], ctx) => {
  if (!chrome.browser) return ctx.skip(chrome.why);
  const page = await chrome.browser.newPage(),
    html = drawn(what);
  for (const word of ['Feedback', 'Comentarios']) {
    await page.setContent(
      `<!doctype html><html data-feedback=""><style>*{box-sizing:border-box;margin:0}button{border:0}${css}</style><body><div class="ph">${html.replace('>Feedback<', `>${word}<`)}</div></body></html>`,
    );
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      const seen = await page.evaluate(() => {
        const all = [...document.querySelectorAll('.sh :is(b, small, h2, p, .sh-slim > span, button)')].filter(
            (e) => e.textContent || e.matches('.sh-x'),
          ),
          at = all.map((e) => {
            const words = document.createRange();
            words.selectNodeContents(e);
            const box = e.getBoundingClientRect(),
              r = e.matches('button') ? box : words.getBoundingClientRect(),
              more = e.matches('.feedback') ? box.top - e.querySelector('.reach')!.getBoundingClientRect().top : 0;
            return {
              is: e.textContent || 'cross',
              l: r.left,
              r: r.right,
              t: r.top - more,
              // A title that ends after two lines still counts the lines nobody sees.
              b: (e.matches('h2, p') ? Math.min(r.bottom, box.bottom) : r.bottom) + more,
              ours: e.matches('.feedback, .sh-x'),
              cut: !e.matches('button') && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0,
            };
          });
        return {
          names: at.map((x) => x.is),
          bad: at.flatMap((x, i) => [
            ...(x.cut || x.l < 0 || x.r > innerWidth ? [`${x.is} is cut`] : []),
            ...at.slice(i + 1).flatMap((y) => (x.l < y.r && y.l < x.r && x.t < y.b && y.t < x.b ? [`${x.is} on ${y.is}`] : [])),
          ]),
          high: at.filter((x) => x.ours).map((x) => x.b - x.t),
        };
      });
      expect(seen.names.join(' ')).toMatch(shows);
      expect(seen.names).toEqual(expect.arrayContaining([word, 'cross']));
      expect(seen.bad, `${width} wide, ${word}`).toEqual([]);
      for (const high of seen.high) expect(high).toBeGreaterThanOrEqual(44);
    }
  }
  await page.close();
});

/** What the beta's page lays over the app's button. */
const marks = /marks\.textContent = `([^`]+)`/.exec(
  readFileSync(`${import.meta.dirname}/../../../../../../tooling/beta/beta-tell-page.js`, 'utf8'),
)![1]!;
// Catches: 27 pixels for a thumb on Home, and a question of ours whose dot nobody could see there, because the glass draws itself with both
// pseudo-elements; on the laptop a bare word with its dot 25 pixels away; a page with a way back and no Feedback; 29 pixels for a thumb in the
// sign-in and wallet windows, and 36 under Day, Week and Month in Markets (#23656).
it.for<[string, string, JSX.Element, number]>([
  [
    'the phone’s Home',
    'ph',
    <header className="top">
      <Feedback />
    </header>,
    44,
  ],
  [
    'a page of the phone that leads back',
    'ph',
    <main className="rm">
      <TillHead pays={false} back={undefined} />
    </main>,
    44,
  ],
  [
    'the laptop’s bar',
    'glass',
    <header className="bar">
      <Feedback />
    </header>,
    28,
  ],
  [
    'the phone’s Markets, under how far back',
    'ph',
    <main className="markets">
      <Lead
        label="Markets"
        figure="12 rose"
        aside={
          <div className="lens">
            <button type="button">Day</button>
            <button type="button">Week</button>
            <button type="button">Month</button>
          </div>
        }
      >
        $4.1B traded
      </Lead>
    </main>,
    44,
  ],
  [
    'the phone’s sign-in and wallet windows',
    'glass over',
    <Over>
      <button type="button" className="x ov-x" />
      <Feedback />
      <div style={{ height: 200 }} />
    </Over>,
    44,
  ],
])(
  'Feedback can be pressed on %s, and its dot sits on its corner',
  { timeout: BROWSER_TEST_TIMEOUT },
  async ([, face, what, high], ctx) => {
    if (!chrome.browser) return ctx.skip(chrome.why);
    const page = await chrome.browser.newPage({ viewport: { width: 360, height: 400 } }),
      phone = face === 'glass' ? '' : 'data-phone';
    document.documentElement.toggleAttribute('data-phone', !!phone);
    const html = drawn(what);
    document.documentElement.removeAttribute('data-phone');
    for (const word of ['Feedback', 'Comentarios']) {
      await page.setContent(
        `<!doctype html><html ${phone} data-feedback="news"><style>*{box-sizing:border-box;margin:0}button{border:0;padding:0}.ph,.glass{--t1:232,240,239;--t3:174,177,180}${all}</style><style>${marks}</style><body><div class="${face} surfaceControls">${html.replace('>Feedback<', `>${word}<`)}</div></body></html>`,
      );
      const seen = await page.evaluate(() => {
        const one = document.querySelector('.feedback')!,
          box = one.getBoundingClientRect(),
          dot = one.querySelector('[data-news]')!,
          at = dot.getBoundingClientRect(),
          x = box.left + box.width / 2,
          hit = (y: number) => one.contains(document.elementFromPoint(x, y));
        let from = Math.round(box.top + box.height / 2),
          to = from;
        while (hit(from - 1)) from--;
        while (hit(to + 1)) to++;
        const look = getComputedStyle(one),
          beside = [...document.querySelectorAll('h1, .back-to')].map((e) => e.getBoundingClientRect());
        return {
          high: to - from + 1,
          dot: [at.width, getComputedStyle(dot).backgroundColor, Math.abs(at.right - box.right) < 6, Math.abs(at.top - box.top) < 6],
          edge: parseFloat(look.borderTopWidth) > 0,
          cut: one.scrollWidth > one.clientWidth + 6 || box.right > innerWidth,
          covers: beside.some((r) => r.left < box.right && box.left < r.right && r.top < box.bottom && box.top < r.bottom),
        };
      });
      expect(seen, word).toEqual({
        high: expect.any(Number),
        dot: [8, 'rgb(126, 232, 181)', true, true],
        edge: true,
        cut: false,
        covers: false,
      });
      expect(seen.high, word).toBeGreaterThanOrEqual(high);
    }
    await page.close();
  },
);
