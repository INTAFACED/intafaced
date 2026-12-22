import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { savedDeskOf } from '../testing/many-charts.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
const say = (name, value) => console.log('LANE45 ' + JSON.stringify({ name, ...value }));
const later = (ms) => new Promise((ok) => setTimeout(ok, ms));
const STEP = { '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1h': 3600, '2h': 7200, '4h': 14400, '6h': 21600, '8h': 28800, '12h': 43200, '1d': 86400 };

async function fakeVenue(page) {
  await page.addInitScript(
    ({ STEP, DEMO_NOW }) => {
      const base = { 'BTC-PERP': 58814, 'ETH-PERP': 3000 };
      const all = ['BTC-PERP', 'ETH-PERP', ...['XSTK', 'XSTD', 'XRSK', 'XLIQ', 'XFND', 'XBIL', 'XCRS', 'XTGM', 'XDEV'].map((b) => b + '-PERP')];
      const V = (window.__venue = { fast: false, n: 0, sockets: new Set(), sent: 0, sentBytes: 0, asked: [], counts: {} });
      const priceOf = (m) => ((base[m] ?? 100) * (1 + Math.sin(V.n / 7 + m.length) / 2000)).toFixed(base[m] ? 1 : 4);
      class FakeSocket extends EventTarget {
        static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
        constructor(url) {
          super();
          this.url = String(url); this.readyState = 0; this.subs = []; this.bufferedAmount = 0;
          setTimeout(() => { this.readyState = 1; V.sockets.add(this); this.emit('open', new Event('open')); }, 5);
        }
        emit(type, event) { this.dispatchEvent(event); this['on' + type]?.(event); }
        push(body) {
          const data = JSON.stringify(body);
          V.sent += 1; V.sentBytes += data.length; V.counts[body.ch ?? body.op] = (V.counts[body.ch ?? body.op] ?? 0) + 1;
          this.emit('message', new MessageEvent('message', { data }));
        }
        send(text) {
          const m = JSON.parse(text);
          V.asked.push(m);
          if (m.op === 'unsubscribe') return void (this.subs = this.subs.filter((s) => !m.channels.some((c) => JSON.stringify(c) === JSON.stringify(s))));
          setTimeout(() => {
            this.push({ op: 'ack', id: m.id, results: m.channels.map((c, i) => ({ i, ok: true, market: c.market ?? null })) });
            for (const c of m.channels) { if (m.op === 'subscribe') this.subs.push(c); this.tick(c, true); }
          }, 5);
        }
        tick(c, first) {
          const p = c.market ? priceOf(c.market) : '0';
          if (c.ch === 'candles') {
            const step = (STEP[c.interval] ?? 60) * 1000;
            this.push({ ch: 'candles', market: c.market, interval: c.interval, data: { type: 'candle', t: Math.floor(DEMO_NOW / step) * step, o: p, h: (Number(p) * 1.001).toFixed(2), l: (Number(p) * 0.999).toFixed(2), c: p, v: String(100 + V.n) } });
          } else if (c.ch === 'trades') {
            if (first) this.push({ ch: 'trades', market: c.market, data: { type: 'status', code: 'trades.live' } });
            else this.push({ ch: 'trades', market: c.market, data: { type: 'trade', tradeId: 't' + V.n + c.market + Math.random(), price: p, quantity: '0.01', side: V.n % 2 ? 'buy' : 'sell', ts: new Date(DEMO_NOW + V.n).toISOString() } });
          } else if (c.ch === 'book') {
            const side = (s) => Array.from({ length: 20 }, (_, i) => [(Number(p) + s * (i + 1)).toFixed(1), String(1 + ((V.n + i) % 9))]);
            this.push({ ch: 'book', market: c.market, data: { type: 'snapshot', marketId: c.market, sequence: V.n + 1, bids: side(-1), asks: side(1) } });
          } else if (c.ch === 'marks') {
            this.push({ ch: 'marks', data: { type: first ? 'snapshot' : 'update', at: DEMO_NOW + V.n, marks: Object.fromEntries(all.map((m) => [m, priceOf(m)])) } });
          }
        }
        close() { this.readyState = 3; V.sockets.delete(this); this.emit('close', new CloseEvent('close', { code: 1000, wasClean: true })); }
      }
      const Real = window.WebSocket;
      window.WebSocket = new Proxy(Real, { construct: (R, [url, ...rest]) => (/\/ws\/stream/.test(String(url)) ? new FakeSocket(url) : new R(url, ...rest)) });
      setInterval(() => {
        if (V.only) { V.n += 1; if (V.n % 20 === 0) for (const s of V.sockets) for (const c of s.subs) if (c.ch === V.only) s.tick(c, false); return; }
        if (!V.fast) return;
        V.n += 1;
        for (const s of V.sockets) for (const c of s.subs) if (c.ch !== 'marks' || V.n % 20 === 0) s.tick(c, false);
      }, 50);
      V.presses = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.name === 'keydown') V.presses.push(e.duration); }).observe({ type: 'event', durationThreshold: 16 });
      V.long = [];
      new PerformanceObserver((list) => { for (const e of list.getEntries()) V.long.push(Math.round(e.duration)); }).observe({ type: 'longtask' });
    },
    { STEP, DEMO_NOW },
  );
}

const middle = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? null;
const metricsOf = async (cdp) => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));

async function measure(page, name) {
  const asked = {};
  page.on('request', (r) => {
    const at = new URL(r.url()).pathname;
    if (at.startsWith('/api/')) asked[at] = (asked[at] ?? 0) + 1;
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await later(4_000);
  await page.evaluate(() => void (window.__venue.fast = true));
  await later(3_000);
  await page.evaluate(() => { window.__venue.long = []; window.__venue.counts = {}; });
  for (const k of Object.keys(asked)) delete asked[k];
  const from = Date.now();
  const runs = [];
  for (let i = 0; i < 5; i += 1) {
    const [a, at] = [await metricsOf(cdp), Date.now()];
    await later(4_000);
    const [b, end] = [await metricsOf(cdp), Date.now()];
    const per = (k) => Math.round(((b[k] - a[k]) * 1e6) / (end - at));
    runs.push({ task: per('TaskDuration'), script: per('ScriptDuration'), layout: per('LayoutDuration') + per('RecalcStyleDuration'), process: per('ProcessTime') });
  }
  const seen = await page.evaluate(() => ({ long: window.__venue.long, counts: window.__venue.counts, subs: [...window.__venue.sockets].flatMap((s) => s.subs) }));
  const seconds = (Date.now() - from) / 1000;
  const perMinute = Object.fromEntries(Object.entries(asked).map(([k, v]) => [k, Math.round((v * 60) / seconds)]));
  const size = page.getByTestId('perps-ticket').getByRole('textbox', { name: /^Size/ });
  await size.click();
  await page.evaluate(() => void (window.__venue.presses = []));
  for (const key of ['1', '2', '3', '4', '5', 'Backspace', 'Backspace', 'Backspace', 'Backspace', 'Backspace', '7', '8']) {
    await page.keyboard.press(key);
    await later(230);
  }
  const presses = await page.evaluate(() => window.__venue.presses);
  expect(seen.subs.length, 'the desk listens to the simulated venue').toBeGreaterThan(0);
  say(name, {
    msPerSecond: Object.fromEntries(['task', 'script', 'layout', 'process'].map((k) => [k, middle(runs.map((r) => r[k]))])),
    runs: runs.map((r) => r.process + '/' + r.task),
    longTasks: seen.long.length, worst: Math.max(0, ...seen.long),
    pressToPaint: { median: middle(presses), worst: Math.max(0, ...presses), of: presses.length },
    seconds, perMinute, total: Object.values(perMinute).reduce((a, b) => a + b, 0),
    frames: seen.counts, subs: seen.subs.map((s) => [s.ch, s.market, s.interval].filter(Boolean).join(':')),
  });
}

test.describe.configure({ mode: 'parallel' });
test('lane45 speed: sixteen charts at 2560', async ({ page }) => {
  test.setTimeout(200_000);
  await openDesk(page, 2560, 1440, async () => {
    await fakeVenue(page);
    await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(16));
    await publishLiveFigures(page);
  });
  await expect(page.getByTestId('venue-chart')).toHaveCount(16);
  await measure(page, 'sixteen charts');
});
for (const [width, height] of [[1440, 900], [2560, 1440]])
  test('lane45 speed: the opening desk at ' + width, async ({ page }) => {
    test.setTimeout(200_000);
    await openDesk(page, width, height, async () => { await fakeVenue(page); await routeChartMarkets(page, { more: true }); await publishLiveFigures(page); }, '/trade/futures?layout=trade');
    await expect(page.getByTestId('perps-ticket')).toBeVisible({ timeout: 30_000 });
    await measure(page, 'opening desk ' + width);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/before-' + width + '.png' });
  });
const TRACED = 'devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking';
async function traced(page, browser, name, ms = 4_000) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  await page.evaluate(() => { window.__venue.long = []; });
  const a = await metricsOf(cdp); const at = Date.now();
  await later(ms);
  const b = await metricsOf(cdp); const seconds = (Date.now() - at) / 1000;
  const long = await page.evaluate(() => window.__venue.long);
  const per = (k) => Math.round(((b[k] - a[k]) * 1000) / seconds);
  await browser.startTracing(page, { categories: TRACED.split(',') });
  await later(3_000);
  const events = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
  const sum = {};
  const why = {};
  for (const e of events) {
    if (e.ph === 'X' && e.dur) { const s = (sum[e.name] ??= { n: 0, ms: 0, most: 0, elements: 0 }); s.n += 1; s.ms += e.dur / 1000; s.most = Math.max(s.most, e.dur / 1000); s.elements += e.args?.elementCount ?? e.args?.beginData?.dirtyObjects ?? 0; }
    if (/Invalidat/.test(e.name)) { const d = e.args?.data ?? {}; const k = [e.name, d.reason, d.extraData, d.nodeName, d.selectorPart, d.changedClass, d.changedAttribute].filter(Boolean).join('|').slice(0, 140); why[k] = (why[k] ?? 0) + 1; }
  }
  const top = Object.entries(sum).sort((x, y) => y[1].ms - x[1].ms).slice(0, 14).map(([k, v]) => `${k} n${v.n} ${Math.round(v.ms)}ms most${Math.round(v.most)} el${v.elements}`);
  const invalid = Object.entries(why).sort((x, y) => y[1] - x[1]).slice(0, 14).map(([k, v]) => `${v} ${k}`);
  say('cost ' + name, { task: per('TaskDuration'), script: per('ScriptDuration'), layout: per('LayoutDuration'), style: per('RecalcStyleDuration'), long, top, invalid });
}
test('lane45 cost: what a price change costs at 1440', async ({ page, browser }) => {
  test.setTimeout(200_000);
  await openDesk(page, 1440, 900, async () => { await fakeVenue(page); await routeChartMarkets(page, { more: true }); await publishLiveFigures(page); }, '/trade/futures?layout=trade');
  await expect(page.getByTestId('perps-ticket')).toBeVisible({ timeout: 30_000 });
  await later(4_000);
  await traced(page, browser, 'nothing moves');
  await page.evaluate(() => void (window.__venue.only = 'marks'));
  await later(1_500);
  await traced(page, browser, 'marks only');
  await page.addStyleTag({ content: '.pdm-tick{animation:none!important}' });
  await later(1_000);
  await traced(page, browser, 'marks, no tint');
  await page.addStyleTag({ content: '[data-testid="perps-watchlist"] tbody{display:none!important}' });
  await later(1_000);
  await traced(page, browser, 'marks, no watchlist rows');
});
