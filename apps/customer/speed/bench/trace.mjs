// What the page's main thread does from a press until its answer, by Chrome's own trace: styles, layouts, scripts, paints, in order of time.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { believes, livePrices, openBrowser, readRecording, replay } from '../replay.mjs';
import { measure, observePress } from '../presses.mjs';
import { SCREENS, SIZES } from '../screens.mjs';
const [dist, only, into, runs = '2', mode = 'live', gap = '700'] = process.argv.slice(2);
const recording = readRecording();
const size = only.split(' ')[0];
const screen = SCREENS[size].find((o) => `${size} ${o.name}` === only);
const unlit = () => {
  for (const kind of [window.WebGLRenderingContext, window.WebGL2RenderingContext])
    if (kind)
      for (const call of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'generateMipmap']) kind.prototype[call] = function () {};
};
const charts = { 'another market': ['ETH', '1h'], 'back to BTC': ['BTC', '1h'], '15 minutes': ['BTC', '15m'], 'the desk': ['BTC', '1h'] };
fs.mkdirSync(into, { recursive: true });
for (let run = 0; run < Number(runs); run++) {
  const server = await replay({ dist, recording, now: Date.now, wait: 40 });
  const browser = await openBrowser(chromium, { args: believes() });
  const context = await browser.newContext({
    ...SIZES[size],
    baseURL: server.origin,
    locale: 'en-US',
    timezoneId: 'UTC',
    storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] },
  });
  const page = await context.newPage();
  const prices = livePrices(page, recording, Date.now);
  await prices.ready;
  if (process.env.FULL) await page.addInitScript(() => void (window.__full = true));
  await page.addInitScript(observePress);
  await page.addInitScript(unlit);
  const tick = () => ['marks', 'book', 'trades'].forEach((ch) => prices.next(ch));
  if (mode === 'live') await page.exposeFunction('__priceAtPress', tick);
  await page.goto(screen.path, { waitUntil: 'commit' });
  await page.waitForFunction(
    (w) => w.every((one) => new RegExp(one).test(document.body?.innerText ?? '')),
    screen.stands.map((o) => o.source),
    { timeout: 60000, polling: 250 },
  );
  await new Promise((d) => setTimeout(d, 4000));
  let first = true;
  for (const step of screen.presses) {
    await new Promise((d) => setTimeout(d, Number(gap)));
    const name = step[0];
    let candle;
    if (charts[name]) {
      const [coin, interval] = charts[name];
      const row = recording.answers[`GET /api/v1/venue/candles?interval=${interval}&limit=240&symbol=${coin}-PERP`].body.value.at(-1);
      candle = { coin, interval, prices: ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]) };
    }
    await browser.startTracing(page, {
      categories: [
        'devtools.timeline',
        'disabled-by-default-devtools.timeline',
        'toplevel',
        'blink',
        'disabled-by-default-v8.cpu_profiler',
      ],
    });
    const spec = {
      name,
      first,
      live: mode === 'live',
      desk: screen.name === 'desk',
      phone: size === 'phone',
      letters: !!step[1].type,
      candle,
    };
    const result = await measure(page, step, spec, mode === 'live' ? () => true : null);
    first = false;
    const all = JSON.parse((await browser.stopTracing()).toString()).traceEvents;
    const begin = all
      .filter((e) => e.name === 'EventDispatch' && ['pointerdown', 'keydown'].includes(e.args?.data?.type))
      .sort((a, b) => a.ts - b.ts)[0];
    if (!begin) continue;
    const until = begin.ts + ((result.answered ?? 200) + 30) * 1000;
    const events = all
      .filter(
        (e) => e.ph === 'X' && e.pid === begin.pid && e.tid === begin.tid && e.dur > 800 && e.ts + e.dur > begin.ts - 5000 && e.ts < until,
      )
      .sort((a, b) => a.ts - b.ts || b.dur - a.dur)
      .map((e) => ({
        n: e.name,
        at: Math.round((e.ts - begin.ts) / 100) / 10,
        d: Math.round(e.dur / 100) / 10,
        w: e.args?.data?.type ?? e.args?.data?.functionName ?? e.args?.elementCount ?? e.args?.beginData?.dirtyObjects,
      }));
    // Which functions ran when: every sample with its whole stack, leaf first.
    const profile = all.find((e) => e.name === 'Profile' && e.pid === begin.pid && e.tid === begin.tid),
      nodes = new Map(),
      samples = [];
    let at = profile?.args.data.startTime ?? 0;
    for (const chunk of all
      .filter((e) => e.name === 'ProfileChunk' && e.pid === begin.pid && profile && e.id === profile.id)
      .sort((a, b) => a.ts - b.ts)) {
      const d = chunk.args.data;
      for (const n of d.cpuProfile?.nodes ?? []) nodes.set(n.id, n);
      (d.cpuProfile?.samples ?? []).forEach((id, i) => {
        at += d.timeDeltas[i];
        const ms = (at - begin.ts) / 1000;
        if (ms < -5 || at > until) return;
        const stack = [];
        for (let n = nodes.get(id); n; n = nodes.get(n.parent)) stack.push(n.callFrame.functionName && !/^[a-z]?\$?\d*$/.test(n.callFrame.functionName) ? n.callFrame.functionName + (n.callFrame.url ? ':' + n.callFrame.lineNumber : '') : `?${(n.callFrame.url ?? '').split('/').at(-1).split('-')[0]}:${n.callFrame.lineNumber}`);
        samples.push([Math.round(ms * 10) / 10, stack.slice(0, -1).join('<')]);
      });
    }
    fs.appendFileSync(
      `${into}/trace.jsonl`,
      JSON.stringify({ screen: only, press: name, mode, gap, run, ...result, events, samples }) + '\n',
    );
  }
  await browser.close();
  await server.close?.();
}
process.exit(0);
