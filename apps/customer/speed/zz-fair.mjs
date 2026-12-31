// Throwaway, never merged: the way Home on several builds in turns, with the next press at one fixed moment and the moment the page takes presses again.
import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { measure, observePress } from './presses.mjs';
import { SCREENS, SIZES, targetOf } from './screens.mjs';
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const { chromium } = await import('@playwright/test');
const recording = readRecording(), kind = arg('kind', 'own'), runs = Number(arg('runs', 6)), gaps = arg('gaps', '220,260,300').split(',').map(Number), dists = arg('dists').split(',');
const HOME = SCREENS.laptop.find((s) => s.name === 'home'), DESK = SCREENS.laptop.find((s) => s.name === 'desk'), step = (s, n) => s.presses.find((p) => p[0] === n);
const toHome = step(DESK, 'Home'), toDesk = step(HOME, 'the desk'), markets = step(HOME, 'Markets');
const row = recording.answers['GET /api/v1/venue/candles?interval=1h&limit=240&symbol=BTC-PERP'].body.value.at(-1);
const candle = { coin: 'BTC', interval: '1h', prices: ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]) };
const spec = (name) => ({ name, first: false, live: false, desk: name === 'Home', phone: false, candle: name === 'the desk' ? candle : undefined });
function unlit() { for (const k of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (k) for (const c of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) k.prototype[c] = function () {}; }
function watch() {
  window.__ev = []; window.__gate = []; window.__nav = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (/^(pointerdown|keydown|click)$/.test(e.name)) window.__ev.push([e.name, Math.round(e.startTime), e.duration, Math.round(e.processingStart - e.startTime), Math.round(e.processingEnd - e.startTime)]); }).observe({ type: 'event', durationThreshold: 16, buffered: true });
  const p = history.pushState; history.pushState = function (...a) { window.__nav.push([Math.round(performance.now()), String(a[2])]); return p.apply(this, a); };
  const d = Object.getOwnPropertyDescriptor(CSSStyleDeclaration.prototype, 'pointerEvents') ?? null; void d;
  // The canvas over the page: the one box that is switched between taking presses and letting them through.
  const seek = () => { const c = [...(document.body?.children ?? [])].find((e) => e.style.position === 'fixed' && e.style.zIndex === '100' && e.firstElementChild?.tagName === 'CANVAS'); if (!c) return setTimeout(seek, 100);
    let was = ''; new MutationObserver(() => { const now = c.hidden ? 'gone' : c.style.pointerEvents; if (now !== was) window.__gate.push([Math.round(performance.now()), (was = now)]); }).observe(c, { attributes: true, attributeFilter: ['style', 'hidden'] }); };
  seek();
  // From Ctrl+K until Search takes letters, and until what it offers stands under the line.
  window.__search = null; addEventListener('keydown', (e) => { if (e.key.toLowerCase() !== 'k' || !e.ctrlKey || window.__search) return; const o = (window.__search = { at: Math.round(e.timeStamp), line: null, rows: null });
    const look = () => { const i = document.querySelector('input[role=combobox]:focus'), f = [...document.querySelectorAll('.fline')].find((x) => x.checkVisibility()); setTimeout(() => { const ms = Math.round(performance.now() - o.at); if (i?.hasAttribute('data-open')) o.line ??= ms; if (f) o.rows ??= ms; if (o.rows === null && ms < 4000) requestAnimationFrame(look); }, 0); }; requestAnimationFrame(look); }, true);
  window.__long = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true });
}
// oxlint-disable-next-line garden/no-wait-for-timeout -- a clock: it presses at a set moment after the last press, which no state of the page can tell it
const rest = (page, ms) => page.waitForTimeout(ms);
let spot = null;
const trace = process.argv.includes('--trace');
/** What the page's own thread did from the press on, task by task, and which pictures reached the screen when. */
function tell(events, name) {
  const press = events.filter((e) => e.name === 'EventDispatch' && /^(pointerdown|keydown)$/.test(e.args?.data?.type)).sort((a, b) => a.ts - b.ts)[0];
  if (!press) return console.log('TASKS', name, 'no press');
  const t0 = press.ts, at = (ts) => Math.round((ts - t0) / 100) / 10, main = events.filter((e) => e.pid === press.pid && e.tid === press.tid && e.ph === 'X');
  const tops = main.filter((e) => /RunTask|ThreadControllerImpl::RunTask/.test(e.name) && e.dur > 2500 && e.ts + e.dur > t0 && e.ts < t0 + 600000).sort((a, b) => a.ts - b.ts);
  let last = -1;
  for (const task of tops) { if (task.ts < last) continue; last = task.ts + task.dur;
    const inside = main.filter((e) => e.ts >= task.ts && e.ts + e.dur <= last && !/RunTask/.test(e.name)), by = {};
    for (const e of inside) { const k = e.name === 'EventDispatch' ? 'on ' + e.args?.data?.type : e.name === 'FunctionCall' ? `fn ${e.args?.data?.functionName || '?'}` : /^(UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit|TimerFire|FireAnimationFrame|RunMicrotasks|ParseHTML|EvaluateScript|v8.compile|MinorGC|MajorGC|HitTest|ResourceReceiveResponse|ResourceFinish|XHRReadyStateChange|HandlePostMessage)$/.test(e.name) ? e.name : null; if (k) by[k] = (by[k] ?? 0) + e.dur / 1000; }
    console.log('TASK', name, `${at(task.ts)}..${at(last)}`, Object.entries(by).filter(([, v]) => v > 0.8).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(' | ')); }
  const shown = events.filter((e) => /Display::FrameDisplayed|^DrawFrame$|FramePresented|SwapEnd|BeginFrame$/.test(e.name) && e.ts > t0 && e.ts < t0 + 500000).map((e) => `${e.name}@${at(e.ts)}`);
  console.log('SHOWN', name, shown.slice(0, 60).join(' '));
}
async function one(dist, gap) {
  const server = await replay({ dist, recording, now: Date.now, wait: 40 }), browser = await openBrowser(chromium, { args: believes() });
  try {
    const stored = [{ name: 'intafaced.next.around', value: 'seen' }];
    if (kind === 'equal') for (const m of ['plain', 'sharp']) stored.push({ name: `intafaced.next.size.desk.${m}`, value: '1' });
    const context = await browser.newContext({ ...SIZES.laptop, ...(kind === 'wide' ? { viewport: { width: 3440, height: 1440 } } : {}), ...(kind === 'sharp' ? { deviceScaleFactor: 2 } : {}), ...(kind === 'calm' ? { reducedMotion: 'reduce' } : {}), baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: stored }] } });
    const page = await context.newPage(); server.asVisitor(false);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const prices = livePrices(page, recording, Date.now); await prices.ready;
    for (const f of [observePress, unlit, watch]) await page.addInitScript(f);
    await page.goto(DESK.path, { waitUntil: 'commit' });
    await page.waitForFunction((w) => w.every((x) => new RegExp(x).test(document.body?.innerText ?? '')), DESK.stands.map((x) => x.source), { timeout: 45000 });
    await rest(page, 4500);
    const t = targetOf(page, toHome), b = await t.boundingBox();
    await page.evaluate((x) => window.__arm(x), { ...spec('Home'), pointer: kind !== 'keys' });
    const cdp = await context.newCDPSession(page), mouse = (type, at, more = {}) => cdp.send('Input.dispatchMouseEvent', { type, ...at, ...more });
    const down = { button: 'left', clickCount: 1 };
    let from; const sent = [], events = [];
    if (trace && spot) { cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'toplevel,devtools.timeline,devtools.timeline.frame,disabled-by-default-devtools.timeline,cc,benchmark' }); }
    if (kind === 'keys') { await t.focus(); from = performance.now(); void page.keyboard.press('Enter'); }
    else { const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 }; await page.mouse.move(at.x, at.y); await rest(page, 80); from = performance.now(); void mouse('mousePressed', at, down); void mouse('mouseReleased', at, down); }
    const till = async (ms) => { const left = ms - (performance.now() - from); if (left > 0) await new Promise((d) => setTimeout(d, left)); };
    if (process.argv.includes('--search')) {
      await till(gap); await page.keyboard.press('Control+K'); await rest(page, 1500);
      const o = await page.evaluate(() => ({ s: window.__search, ev: window.__ev })), first = o.ev.find((e) => /pointerdown|keydown/.test(e[0]));
      await page.keyboard.type('btc'); await rest(page, 700); const words = await page.evaluate(() => document.querySelector('input[role=combobox]:focus')?.value + ' / ' + [...document.querySelectorAll('.fline')].filter((x) => x.checkVisibility())[0]?.textContent.slice(0, 40));
      return { screen: first[2], gap: o.s ? o.s.at - first[1] : null, line: o.s?.line ?? null, rows: o.s?.rows ?? null, words, err: errors.length };
    }
    if (spot) {
      // The hand goes to Markets at once, and presses at a moment that has nothing to do with how fast this build was.
      await till(40); void mouse('mouseMoved', spot); sent.push(performance.now() - from); await till(gap); sent.push(performance.now() - from); void mouse('mousePressed', spot, down).then(() => sent.push(performance.now() - from)); void mouse('mouseReleased', spot, down);
      await till(gap + 700);
    } else { await till(1500); const m = await targetOf(page, markets).boundingBox(); spot = { x: m.x + m.width / 2, y: m.y + m.height / 2 }; return null; }
    const o = await page.evaluate(() => ({ home: window.__result(), ev: window.__ev, gate: window.__gate, nav: window.__nav, path: location.pathname, long: window.__long, tab: [...document.querySelectorAll('[role=tab][aria-selected=true]')].some((e) => e.checkVisibility() && /Markets/.test(e.textContent)) }));
    if (trace) { const over = new Promise((d) => cdp.once('Tracing.tracingComplete', d)); await cdp.send('Tracing.end'); await over; tell(events, `${dist.split('/').at(-1)} ${kind} ${gap}`); }
    const first = o.ev.find((e) => /pointerdown|keydown/.test(e[0])), second = o.ev.filter((e) => e[0] === 'pointerdown' && e[1] > first[1] + 60)[0];
    const open = o.gate.find((g) => g[0] > first[1] && (g[1] === 'none' || g[1] === 'gone'));
    const gates = o.gate.filter((g) => g[0] > first[1]).map((g) => [g[0] - first[1], g[1]]), before = second ? gates.filter((g) => g[0] <= second[1] - first[1]).at(-1) : null;
    const out = { clock: o.home.answered, screen: first[2], script: first[4], gate: open ? open[0] - first[1] : null, gap: second ? second[1] - first[1] : null, took: o.tab, sent: sent.map(Math.round), gates, was: before?.[1] ?? null, long: o.long.filter((x) => x[0] + x[1] > first[1] && x[0] < first[1] + 700).map((x) => [x[0] - first[1], x[1]]), next: second?.[2] ?? null, err: errors.length };
    if (trace) return out;
    // And the ways after it: back to the desk, Home again, the desk again.
    if (!out.took) { await page.mouse.click(spot.x, spot.y); await rest(page, 900); }
    for (const [n, s] of [['desk', toDesk], ['Home again', toHome], ['desk again', toDesk]]) { for (const ch of ['marks', 'book', 'trades']) prices.next(ch); const m = await measure(page, s, spec(s[0]), null).catch((e) => ({ error: e.message.slice(0, 60) })); out[n] = m.answered ?? null; out[n + ' ready'] = m.stands ?? null; await rest(page, 1300); }
    return out;
  } finally { await browser.close(); await server.close(); }
}
const names = dists.map((d) => d.split('/').at(-1)), all = dists.map(() => []);
if (!process.argv.includes('--search')) await one(dists[0], 0);
console.log('SPOT', JSON.stringify(spot));
for (let r = 0; r < runs; r++) for (let i = 0; i < dists.length; i++) { const k = (r % 2 ? dists.length - 1 - i : i); try { const o = await one(dists[k], gaps[r % gaps.length]); all[k].push(o); console.log('ROW', kind, names[k], r, JSON.stringify(o)); } catch (e) { console.log(names[k], r, 'BROKE', e.message.slice(0, 300)); process.exitCode = 1; } }
const mid = (a) => { a = a.filter((x) => x !== null && x !== undefined).sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
for (const f of process.argv.includes('--search') ? ['screen', 'gap', 'line', 'rows'] : ['clock', 'screen', 'script', 'gate', 'next', 'desk', 'desk ready', 'Home again', 'Home again ready', 'desk again', 'desk again ready']) console.log('SUM', kind.padEnd(5), f.padEnd(17), names.map((n, k) => `${n} ${Math.round(mid(all[k].map((o) => o[f])))} (max ${Math.round(Math.max(...all[k].map((o) => o[f] ?? 0)))})`).join('   '));
if (!trace && !process.argv.includes('--search')) console.log('SUM', kind.padEnd(5), 'missed'.padEnd(17), names.map((n, k) => `${n} ${all[k].filter((o) => !o.took).map((o) => o.gap).sort().join(',') || 'none'} of ${all[k].length}`).join('   '));
