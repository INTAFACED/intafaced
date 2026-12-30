// throwaway: traces the ways between the desk and Home. Not committed.
import fs from 'node:fs';
import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { observePress, measure } from './presses.mjs';
import { SCREENS, SIZES } from './screens.mjs';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const { chromium } = await import('@playwright/test');
const recording = readRecording();
const from = arg('from', 'desk'), rounds = Number(arg('rounds', 4)), trace = arg('trace', ''), cats = arg('trace', '') !== '';
const HOME = SCREENS.laptop.find((s) => s.name === 'home'), DESK = SCREENS.laptop.find((s) => s.name === 'desk');
const toDesk = HOME.presses.find((p) => p[0] === 'the desk'), toHome = DESK.presses.find((p) => p[0] === 'Home');
const key = 'GET /api/v1/venue/candles?interval=1h&limit=240&symbol=BTC-PERP', row = recording.answers[key].body.value.at(-1);
const candle = { coin: 'BTC', interval: '1h', prices: ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]) };
function unlit() { for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (kind) for (const call of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) kind.prototype[call] = function () {}; }
export async function one(dist) {
  const server = await replay({ dist, recording, now: Date.now, wait: 40 });
  const browser = await openBrowser(chromium, { args: believes() });
  try {
    const context = await browser.newContext({ ...SIZES.laptop, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] } });
    const page = await context.newPage(); server.asVisitor(false);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const prices = livePrices(page, recording, Date.now); await prices.ready;
    await page.addInitScript(observePress); await page.addInitScript(unlit);
    const screen = from === 'desk' ? DESK : HOME;
    await page.goto(screen.path, { waitUntil: 'commit' });
    await page.waitForFunction((w) => w.every((x) => new RegExp(x).test(document.body?.innerText ?? '')), screen.stands.map((x) => x.source), { timeout: 45000 });
    await page.waitForTimeout(6500);
    const cdp = await context.newCDPSession(page), out = [];
    for (let i = 0; i < rounds; i++) {
      const home = (from === 'desk') === (i % 2 === 0), step = home ? toHome : toDesk;
      for (const ch of ['marks', 'book', 'trades']) prices.next(ch);
      await page.waitForTimeout(i ? 1800 : 600);
      const events = [];
      if (cats) { cdp.removeAllListeners('Tracing.dataCollected'); cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline,blink.user_timing,toplevel' + (process.argv.includes('--cpu') ? ',disabled-by-default-v8.cpu_profiler' : '') + (process.argv.includes('--inv') ? ',disabled-by-default-devtools.timeline.stack' : '') }); }
      const spec = { name: home ? 'Home' : 'the desk', first: false, live: false, desk: home, phone: false, candle: home ? undefined : candle };
      if (arg('prof', '')) { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start'); }
      const m = await measure(page, step, spec, null);
      if (arg('prof', '')) { const { profile } = await cdp.send('Profiler.stop'); fs.writeFileSync(`${arg('prof')}-${i}-${home ? 'home' : 'desk'}.cpuprofile`, JSON.stringify(profile)); }
      if (cats) { const over = new Promise((d) => cdp.once('Tracing.tracingComplete', d)); await cdp.send('Tracing.end'); await over; fs.writeFileSync(`${trace}-${i}-${home ? 'home' : 'desk'}.json`, JSON.stringify(events)); m.sum = sum(events, m.answered); }
      out.push({ to: home ? 'home' : 'desk', ...m });
    }
    if (errors.length) console.log('PAGE ERRORS', errors);
    return out;
  } finally { await browser.close(); await server.close(); }
}
function sum(events, answered) {
  const press = events.filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'pointerdown').at(-1); if (!press) return 'no press';
  const { pid, tid } = press, t0 = press.ts, t1 = t0 + answered * 1000;
  const mine = events.filter((e) => e.pid === pid && e.tid === tid && e.ph === 'X' && e.ts >= t0 && e.ts < t1);
  const by = {}; for (const e of mine) { if (!/^(UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit|EventDispatch|FireAnimationFrame|TimerFire|RunMicrotasks|HitTest|IntersectionObserverController|MinorGC|MajorGC)/.test(e.name)) continue; const o = (by[e.name] ??= { n: 0, ms: 0, el: 0 }); o.n++; o.ms += e.dur / 1000; o.el += e.args?.elementCount ?? 0; }
  return Object.entries(by).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => `${k} ${v.ms.toFixed(0)}ms/${v.n}${v.el ? '/' + v.el + 'el' : ''}`).join(', ');
}
if (process.argv[1].endsWith('zz-trace.mjs')) {
  const dists = arg('dists', 'apps/customer/dist').split(','), runs = Number(arg('runs', 1)), all = dists.map(() => []);
  for (let r = 0; r < runs; r++) for (const k of r % 2 ? [...dists.keys()].reverse() : [...dists.keys()]) { const o = await one(dists[k]); all[k].push(o); if (cats) for (const x of o) console.log(x.to, Math.round(x.answered), Math.round(x.stands), x.error ?? '', x.sum); }
  const mid = (a) => a.toSorted((x, y) => x - y)[a.length >> 1];
  dists.forEach((d, k) => { for (let i = 0; i < rounds; i++) { const xs = all[k].map((o) => o[i]); console.log(d.split('/').at(-1).padEnd(20), i, xs[0].to, 'answers', Math.round(mid(xs.map((x) => x.answered ?? 9999))), 'stands', Math.round(mid(xs.map((x) => x.stands ?? 9999))), '  ', xs.map((x) => `${Math.round(x.answered)}/${Math.round(x.stands)}${x.error ? '!' + x.error : ''}`).join(' ')); } });
}
