// Throwaway: the first way Home, as the main thread lived it, and its CPU profile.
import fs from 'node:fs';
import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs';
import { measure, observePress } from './presses.mjs';
import { SCREENS, SIZES } from './screens.mjs';
const [dist, mode, runs, out] = process.argv.slice(2), { chromium } = await import('@playwright/test'), recording = readRecording();
const DESK = SCREENS.laptop.find((s) => s.name === 'desk'), step = DESK.presses.find((p) => p[0] === 'Home');
function unlit() { for (const k of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) if (k) for (const c of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) k.prototype[c] = function () {}; }
for (let r = 0; r < Number(runs); r++) {
  const server = await replay({ dist, recording, now: Date.now, wait: 40 }), browser = await openBrowser(chromium, { args: believes() });
  try {
    const context = await browser.newContext({ ...SIZES.laptop, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] } });
    const page = await context.newPage(); server.asVisitor(false);
    const prices = livePrices(page, recording, Date.now); await prices.ready;
    await page.addInitScript(observePress); await page.addInitScript(unlit);
    await page.goto(DESK.path, { waitUntil: 'commit' });
    await page.waitForFunction((w) => w.every((x) => new RegExp(x).test(document.body?.innerText ?? '')), DESK.stands.map((x) => x.source), { timeout: 45000 });
    await page.waitForTimeout(6000);
    const cdp = await context.newCDPSession(page), events = [];
    for (const ch of ['marks', 'book', 'trades']) prices.next(ch); await page.waitForTimeout(700);
    if (mode === 'line') { cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value)); await cdp.send('Tracing.start', { transferMode: 'ReportEvents', categories: 'devtools.timeline,toplevel,cc,viz,disabled-by-default-devtools.timeline.stack' }); }
    else { await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 100 }); await cdp.send('Profiler.start'); }
    const m = await measure(page, step, { name: 'Home', first: false, live: false, desk: true, phone: false }, null);
    if (mode !== 'line') { const { profile } = await cdp.send('Profiler.stop'); fs.writeFileSync(`${out}-${r}.cpuprofile`, JSON.stringify(profile)); console.log('profiled', Math.round(m.answered), Math.round(m.stands), m.error ?? ''); continue; }
    const over = new Promise((d) => cdp.once('Tracing.tracingComplete', d)); await cdp.send('Tracing.end'); await over;
    const press = events.filter((e) => e.name === 'EventDispatch' && e.args?.data?.type === 'pointerdown').at(0), t0 = press.ts;
    console.log(`LINE run ${r} answers ${Math.round(m.answered)} stands ${Math.round(m.stands)} ${m.error ?? ''}`);
    const mine = events.filter((e) => e.pid === press.pid && e.tid === press.tid && e.ph === 'X' && e.dur >= 700 && e.ts >= t0 - 1000 && e.ts < t0 + 260000).sort((a, b) => a.ts - b.ts || b.dur - a.dur), stack = [];
    for (const e of mine) { while (stack.length && stack.at(-1) <= e.ts) stack.pop(); if (/^(ThreadControllerImpl|SequenceManager|Scheduler|Receive mojo|LocalDOMWindow)/.test(e.name)) continue; const d = e.args?.data ?? {}, b = e.args?.beginData ?? {}, st = (d.stackTrace ?? b.stackTrace ?? []).slice(0, 3).map((f) => `${f.functionName}@${f.url.split('/').at(-1).slice(0, 14)}:${f.lineNumber}:${f.columnNumber}`).join('<');
      console.log('LINE', `${((e.ts - t0) / 1000).toFixed(1)}`.padStart(7), `${(e.dur / 1000).toFixed(1)}`.padStart(6), '  '.repeat(stack.length) + e.name, d.type ?? d.functionName ?? '', e.args?.elementCount ?? '', b.dirtyObjects ?? '', b.totalObjects ?? '', st); stack.push(e.ts + e.dur); }
  } finally { await browser.close(); await server.close(); }
}
