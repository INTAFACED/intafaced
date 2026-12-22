import { expect, test } from '@playwright/test';
import { openDesk, publishLiveFigures, routeChartMarkets, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { readChartLibrary, savedDeskOf } from '../testing/many-charts.test-util.mjs';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
const say = (name, value) => console.log('LANE46 ' + JSON.stringify({ name, ...value }));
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
          } else if (c.ch === 'prices') {
            this.push({ ch: 'prices', data: { type: first ? 'snapshot' : 'update', at: DEMO_NOW + V.n, prices: Object.fromEntries(all.map((m) => [m, [priceOf(m), priceOf(m)]])) } });
          }
        }
        close() { this.readyState = 3; V.sockets.delete(this); this.emit('close', new CloseEvent('close', { code: 1000, wasClean: true })); }
      }
      const Real = window.WebSocket;
      window.WebSocket = new Proxy(Real, { construct: (R, [url, ...rest]) => (/\/ws\/stream/.test(String(url)) ? new FakeSocket(url) : new R(url, ...rest)) });
      setInterval(() => {
        if (!V.fast) return;
        V.n += 1;
        for (const s of V.sockets) for (const c of s.subs) if (c.ch !== 'prices' || V.n % 20 === 0) s.tick(c, false);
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


const study = (kind, inputs, color, n = 1) => ({ id: kind + '-' + n, kind, inputs, color, hiddenOn: [] });
const FOUR = {
  studies: [
    study('ema', { period: '20', source: 'close' }, 'ma-1'),
    study('bollinger', { period: '20', multiplier: '2' }, 'ma-2'),
    study('rsi', { period: '14' }, 'ma-3'),
    study('macd', { fast: '12', slow: '26', signal: '9' }, 'ma-1'),
  ],
  remembered: { volume: { inputs: {}, color: 'ma-1' } },
  legendAlways: false,
};
const calibrate = (page) =>
  page.evaluate(() => {
    const runs = [];
    for (let r = 0; r < 7; r += 1) {
      const from = performance.now();
      let x = 0;
      const seen = new Map();
      for (let i = 0; i < 400000; i += 1) { x += Math.sqrt(i) * 1.0001; if (i % 8 === 0) seen.set('k' + (i % 5000), x); }
      runs.push(performance.now() - from + (x > 1e300 ? 1 : 0));
    }
    return runs.sort((a, b) => a - b)[3];
  });

async function traced(page) {
  await later(4_000);
  const cdp = await page.context().newCDPSession(page);
  await page.evaluate(() => void (window.__venue.fast = true));
  await later(2_000);
  const events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => { for (const e of value) if (/UpdateLayoutTree|^Layout$|Invalidation|FunctionCall|FireAnimationFrame/.test(e.name)) events.push(e); });
  await cdp.send('Tracing.start', { transferMode: 'ReportEvents', traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.stack', 'disabled-by-default-devtools.timeline.invalidationTracking', 'v8.execute'] } });
  const box = await page.getByTestId('pc-host').first().boundingBox();
  const until = Date.now() + 3_000;
  for (let i = 0; Date.now() < until; i += 1) { await page.mouse.move(box.x + 60 + (i * 7) % (box.width - 160), box.y + 40 + (i * 3) % (box.height - 90)); await later(12); }
  const done = new Promise((ok) => cdp.once('Tracing.tracingComplete', ok));
  await cdp.send('Tracing.end');
  await done;
  events.sort((a, b) => a.ts - b.ts);
  let before = [];
  const places = new Map();
  const passes = [];
  for (const e of events) {
    if (/Invalidation/.test(e.name)) { before.push(e); continue; }
    if (e.name !== 'UpdateLayoutTree') continue;
    const by = new Map();
    for (const one of before) {
      const d = one.args?.data ?? {};
      const top = d.stackTrace?.[0];
      const said = [one.name.replace('InvalidationTracking', ''), d.reason ?? '', (d.nodeName ?? '').slice(0, 70), d.subtree ? 'SUBTREE' : '', d.changedClass ?? d.changedId ?? d.changedAttribute ?? d.changedPseudo ?? '', (d.selectors ?? []).slice(0, 2).map((s) => s.selector ?? '').join(' ; ').slice(0, 160), d.extraData ?? '', (d.stackTrace ?? []).slice(0, 5).map((f) => { places.set(f.url + '#' + f.lineNumber + '#' + f.columnNumber, f); return (f.functionName || '-') + ':' + f.lineNumber + ':' + f.columnNumber; }).join(' < ')].join('|');
      by.set(said, (by.get(said) ?? 0) + 1);
    }
    passes.push({ ms: Math.round((e.dur ?? 0) / 100) / 10, elements: e.args?.elementCount ?? null, by: [...by.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14) });
    before = [];
  }
  const buckets = {};
  for (const p of passes) { const k = p.elements === null ? 'null' : p.elements < 50 ? '<50' : p.elements < 200 ? '<200' : p.elements < 1000 ? '<1000' : '>=1000'; buckets[k] ??= { n: 0, ms: 0 }; buckets[k].n += 1; buckets[k].ms = Math.round(buckets[k].ms + p.ms); }
  say('passes', { n: passes.length, ms: Math.round(passes.reduce((s, p) => s + p.ms, 0)), buckets });
  const total = new Map();
  for (const p of passes) if (p.ms > 2) for (const [said] of p.by) { const was = total.get(said) ?? { n: 0, ms: 0 }; was.n += 1; was.ms = Math.round(was.ms + p.ms); total.set(said, was); }
  for (const [said, t] of [...total.entries()].sort((a, b) => b[1].ms - a[1].ms).slice(0, 30)) say('in slow passes', { ...t, said });
  const wanted = new Set();
  for (const p of [...passes].sort((a, b) => b.ms - a.ms).slice(0, 8)) {
    say('slow', { ...p, by: p.by.slice(0, 6) });
    for (const [said] of p.by) for (const m of said.matchAll(/:(\d+):(\d+)/g)) wanted.add(m[1] + '#' + m[2]);
  }
  let told = 0;
  for (const [key, f] of places) {
    if (!wanted.has(f.lineNumber + '#' + f.columnNumber) || told > 40) continue;
    told += 1;
    const text = await page.evaluate(async (u) => (await fetch(u)).text(), f.url).catch(() => '');
    const line = text.split('\n')[f.lineNumber - 1] ?? text.split('\n')[f.lineNumber] ?? '';
    say('source', { at: f.lineNumber + ':' + f.columnNumber, text: line.slice(Math.max(0, f.columnNumber - 160), f.columnNumber + 120) });
  }
}

for (const [name, studies] of [['four indicators each', FOUR]])
  test('lane46 speed: sixteen charts, ' + name, async ({ page }) => {
    test.setTimeout(240_000);
    await readChartLibrary(page);
    await openDesk(page, 2560, 1440, async () => {
      await fakeVenue(page);
      await routeDeskSettings(page, 'trade.desk.layouts', savedDeskOf(16));
      await routeDeskSettings(page, 'trade.desk.settings', { chart: { studies } });
      await publishLiveFigures(page);
    });
    await expect(page.getByTestId('venue-chart')).toHaveCount(16);
    await traced(page);
    return;
    await later(4_000);
    const machine = await calibrate(page);
    await measure(page, name);
    const drawn = await page.evaluate(() => window.__charts.map((c) => { try { return c.series.map((s) => { try { return s.data().length; } catch { return -1; } }); } catch { return []; } }));
    say(name + ' check', { machine: Math.round(machine * 100) / 100, charts: drawn.length, series: drawn.slice(0, 40).map((s) => s.join('/')) });
    if (studies.studies.length > 0) expect(Math.min(...drawn.map((s) => s.length)), 'every chart draws its indicators').toBeGreaterThanOrEqual(9);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: process.env.PERPS_FIT_SHOTS + '/speed-' + studies.studies.length + '.png' });
  });
