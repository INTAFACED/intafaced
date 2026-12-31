// Throwaway, never merged: the way Home, an action right after it and the way back, on several builds in turns.
import fs from 'node:fs';
import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { measure, observePress } from './presses.mjs';
import { SCREENS, SIZES, targetOf } from './screens.mjs';
const after = () => Number(arg('after', 0)), settle = () => Number(arg('settle', 4500));
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i < 0 ? d : process.argv[i + 1]; };
const { chromium } = await import('@playwright/test');
const recording = readRecording(), kind = arg('kind', 'own'), runs = Number(arg('runs', 3)), pics = arg('pictures', ''), tracing = process.argv.includes('--trace');
const HOME = SCREENS.laptop.find((s) => s.name === 'home'), DESK = SCREENS.laptop.find((s) => s.name === 'desk');
const step = (s, n) => s.presses.find((p) => p[0] === n);
const toHome = step(DESK, 'Home'), toDesk = step(HOME, 'the desk'), markets = step(HOME, 'Markets');
const row = recording.answers['GET /api/v1/venue/candles?interval=1h&limit=240&symbol=BTC-PERP'].body.value.at(-1);
const candle = { coin: 'BTC', interval: '1h', prices: ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]) };
const spec = (name) => ({ name, first: false, live: false, desk: name === 'Home', phone: false, candle: name === 'the desk' ? candle : undefined });
function unlit() { for (const k of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (k) for (const c of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) k.prototype[c] = function () {}; }
function inputs() { window.__inp = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (/^(pointerdown|pointerup|click|keydown)$/.test(e.name)) window.__inp.push([Math.round(e.startTime), e.name, e.duration]); }).observe({ type: 'event', durationThreshold: 16, buffered: true }); }
const state = (page) => page.evaluate(() => {
  const desk = document.querySelector('.summit'), rolled = [...document.querySelectorAll('.summit .scroll')].map((e) => Math.round(e.scrollTop)).filter(Boolean);
  return { path: location.pathname, zoom: document.body.style.zoom || document.documentElement.style.zoom, deskZoom: desk?.style.zoom || '', leaving: document.querySelectorAll('.leaving').length, clip: desk?.style.clipPath || '',
    size: document.querySelector('form.orderForm [data-label="Size"] input')?.value ?? null, rolled, focus: document.activeElement?.tagName + ':' + (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent ?? '').slice(0, 20),
    focusHidden: !!document.activeElement?.closest('.leaving,[data-rests]'), kept: Object.entries(localStorage).filter(([k]) => k.includes('next.size')).join(';') };
});
function sum(events, until) {
  const press = events.filter((e) => e.name === 'EventDispatch' && /^(pointerdown|keydown)$/.test(e.args?.data?.type)).at(0); if (!press) return 'no press';
  const by = {};
  for (const e of events) if (e.pid === press.pid && e.tid === press.tid && e.ph === 'X' && e.ts >= press.ts && e.ts < press.ts + until * 1000 && /^(UpdateLayoutTree|Layout|PrePaint|Paint|Layerize|Commit|EventDispatch|FireAnimationFrame|MinorGC|MajorGC)$/.test(e.name)) {
    const o = (by[e.name] ??= { n: 0, ms: 0, el: 0 }); o.n++; o.ms += e.dur / 1000; o.el += e.args?.elementCount ?? 0; }
  return Object.entries(by).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => `${k} ${v.ms.toFixed(1)}ms/${v.n}x${v.el ? '/' + v.el + 'el' : ''}`).join(', ');
}
async function one(dist, tag) {
  const server = await replay({ dist, recording, now: Date.now, wait: 40 }), browser = await openBrowser(chromium, { args: believes() });
  try {
    const stored = [{ name: 'intafaced.next.around', value: 'seen' }];
    if (kind === 'equal') for (const m of ['plain', 'sharp']) stored.push({ name: `intafaced.next.size.desk.${m}`, value: '1' });
    const context = await browser.newContext({ ...SIZES.laptop, ...(kind === 'wide' ? { viewport: { width: 3440, height: 1440 } } : {}), ...(kind === 'sharp' ? { deviceScaleFactor: 2 } : {}), ...(kind === 'calm' ? { reducedMotion: 'reduce' } : {}), baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: stored }] } });
    const page = await context.newPage(); server.asVisitor(false);
    const errors = []; page.on('pageerror', (e) => errors.push(e.message));
    const prices = livePrices(page, recording, Date.now); await prices.ready;
    for (const f of [observePress, unlit, inputs]) await page.addInitScript(f);
    await page.goto(DESK.path, { waitUntil: 'commit' });
    await page.waitForFunction((w) => w.every((x) => new RegExp(x).test(document.body?.innerText ?? '')), DESK.stands.map((x) => x.source), { timeout: 45000 });
    await page.waitForTimeout(settle());
    const size = page.locator('form.orderForm [data-label="Size"] input').first();
    await size.fill('123'); await page.evaluate(() => { const l = [...document.querySelectorAll('.summit .scroll')].find((e) => e.scrollHeight > e.clientHeight + 60 && e.checkVisibility()); if (l) l.scrollTop = 40; });
    await page.waitForTimeout(500);
    const before = await state(page), out = { answers: {}, before }, cdp = await context.newCDPSession(page);
    const shot = async (n) => { if (pics) await page.screenshot({ path: `${pics}/${tag}-${kind}-${n}.png` }); };
    await shot('1-desk');
    if (kind === 'rapid') {
      // Home, the desk, Home, the desk, each before the way before it is over.
      for (const [i, s] of [toHome, toDesk, toHome, toDesk].entries()) { const t = targetOf(page, s); await t.waitFor({ state: 'visible', timeout: 5000 }); const b = await t.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2 + (i % 2)); await page.waitForTimeout(380); }
      await page.waitForTimeout(1500); out.after = await state(page); await shot('4-back');
      out.inputs = await page.evaluate(() => window.__inp); out.errors = errors; return out;
    }
    const time = async (name, s, i) => {
      for (const ch of ['marks', 'book', 'trades']) prices.next(ch);
      const events = [];
      if (tracing) { cdp.removeAllListeners('Tracing.dataCollected'); cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline' }); }
      let m;
      if (kind === 'keys' && name !== 'Markets') {
        await targetOf(page, s).focus();
        const bad = await page.evaluate((x) => window.__arm(x), { ...spec(name), pointer: false });
        await page.keyboard.press('Enter');
        m = bad ? { error: bad } : await page.evaluate(async () => { const o = window.__result(), t = performance.now(); while (!o.error && o.stands === null && performance.now() - t < 5500) await new Promise((d) => setTimeout(d, 25)); return { answered: o.answered, stands: o.stands, error: o.error }; });
      } else m = await measure(page, s, spec(name), null);
      if (tracing) { const over = new Promise((d) => cdp.once('Tracing.tracingComplete', d)); await cdp.send('Tracing.end'); await over; m.sum = sum(events, m.answered ?? 200); }
      out.answers[i] = m;
    };
    // The first way Home, and at once a press there: as soon as Home has answered, long before the desk is folded away.
    const arm = await page.evaluate((x) => window.__arm(x), { ...spec('Home'), pointer: kind !== 'keys' });
    const events = [];
    if (tracing) { cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline' }); }
    const t = targetOf(page, toHome), nbAt = { at: 0 }; if (after()) { await page.exposeFunction('__noop', () => 0); }
    nbAt.at = performance.now();
    if (kind === 'keys') { await t.focus(); await page.keyboard.press('Enter'); } else { const b = await t.boundingBox(); await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2); }
    const first = await page.evaluate(async () => { const o = window.__result(); while (!o.error && o.answered === null) await new Promise((d) => requestAnimationFrame(d)); return { ...o, spec: undefined, leaving: document.querySelectorAll('.leaving').length }; });
    const next = targetOf(page, markets); let tries = 0;
    await page.evaluate((x) => window.__arm(x), { ...spec('Markets'), pointer: true });
    const nb = await next.boundingBox();
    if (after()) { const left = after() - (performance.now() - nbAt.at); if (left > 0) await page.waitForTimeout(left); }
    const lateBy = Math.round(performance.now() - nbAt.at);
    if (nb) for (; tries < 4; ) { tries++; await page.mouse.click(nb.x + nb.width / 2, nb.y + nb.height / 2); await page.waitForTimeout(tries === 1 ? 250 : 380); if (await page.evaluate(() => window.__result().answered !== null)) break; }
    await page.waitForFunction(() => window.__result().stands !== null || window.__result().error, undefined, { timeout: 6000 }).catch(() => {});
    if (tracing) { const over = new Promise((d) => cdp.once('Tracing.tracingComplete', d)); await cdp.send('Tracing.end'); await over; first.sum = sum(events, first.answered ?? 200); }
    out.answers['1 Home'] = { ...first, error: arm ?? first.error }; const f = await page.evaluate(() => window.__result());
    out.answers['2 Markets at once'] = { answered: f.answered, stands: f.stands, error: f.error, tries, lateBy }; if (arg('short', '')) { out.after = await state(page); out.inputs = await page.evaluate(() => window.__inp); out.errors = errors; return out; } await page.waitForTimeout(900);
    await time('the desk', toDesk, '3 desk'); await page.waitForTimeout(1200); out.after = await state(page); await shot('4-back');
    await time('Home', toHome, '4 Home again').catch((e) => (out.answers['4 Home again'] = { error: e.message.slice(0, 80) })); await page.waitForTimeout(1200); out.home = await state(page); await shot('5-home');
    await time('the desk', toDesk, '5 desk again').catch((e) => (out.answers['5 desk again'] = { error: e.message.slice(0, 80) })); await page.waitForTimeout(1200); out.end = await state(page);
    out.inputs = await page.evaluate(() => window.__inp); out.errors = errors;
    return out;
  } finally { await browser.close(); await server.close(); }
}
if (pics) fs.mkdirSync(pics, { recursive: true });
const dists = arg('dists').split(','), all = dists.map(() => []), names = dists.map((d) => d.split('/').at(-1));
for (let r = 0; r < runs; r++) for (const k of r % 2 ? [...dists.keys()].reverse() : [...dists.keys()]) {
  try { const o = await one(dists[k], names[k] + r); all[k].push(o); if (r === 0) console.log(names[k], JSON.stringify({ before: o.before, after: o.after, home: o.home, end: o.end })); if (o.errors.length) console.log(names[k], 'PAGE ERRORS', o.errors); console.log(names[k], r, 'event timing', JSON.stringify(o.inputs)); if (tracing) for (const [n, m] of Object.entries(o.answers)) if (m.sum) console.log('TRACE', names[k], r, n, m.sum); }
  catch (e) { console.log(names[k], r, 'BROKE', e.message.slice(0, 400)); process.exitCode = 1; }
}
const mid = (a) => a.toSorted((x, y) => x - y)[a.length >> 1];
for (const n of Object.keys(all[0][0]?.answers ?? {})) dists.forEach((_, k) => { const xs = all[k].map((o) => o.answers[n]).filter(Boolean); console.log('TIME', kind.padEnd(6), n.padEnd(20), names[k].padEnd(5), `${Math.round(mid(xs.map((x) => x.answered ?? 9999)))}/${Math.round(mid(xs.map((x) => x.stands ?? 9999)))}`.padEnd(11), 'worst', `${Math.round(Math.max(...xs.map((x) => x.answered ?? 9999)))}`.padEnd(6), xs.map((x) => `${Math.round(x.answered ?? -1)}/${Math.round(x.stands ?? -1)}${x.tries > 1 ? 'x' + x.tries : ''}${x.lateBy ? '@' + x.lateBy : ''}${x.error ? '!' + x.error : ''}`).join(' ')); });
