// What the browser runs between a press and its answer, by function. For causes only: the profiler itself takes time.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { believes, livePrices, openBrowser, readRecording, replay } from '../replay.mjs';
import { measure, observePress } from '../presses.mjs';
import { SCREENS, SIZES } from '../screens.mjs';
const [dist, only, into, runs = '3', mode = 'live'] = process.argv.slice(2);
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
  const cdp = await context.newCDPSession(page);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 100 });
  let first = true;
  for (const step of screen.presses) {
    await new Promise((d) => setTimeout(d, 700));
    const name = step[0];
    let candle;
    if (charts[name]) {
      const [coin, interval] = charts[name];
      const row = recording.answers[`GET /api/v1/venue/candles?interval=${interval}&limit=240&symbol=${coin}-PERP`].body.value.at(-1);
      candle = { coin, interval, prices: ['openPrice', 'highPrice', 'lowPrice', 'closePrice'].map((k) => row[k]) };
    }
    await cdp.send('Profiler.start');
    const spec = {
      name,
      first,
      live: mode === 'live',
      desk: screen.name === 'desk',
      phone: size === 'phone',
      letters: !!step[1].type,
      candle,
    };
    const got = await measure(page, step, spec, null);
    first = false;
    const { profile } = await cdp.send('Profiler.stop');
    console.log(`${only}: ${name} ${got.error ?? `${Math.round(got.answered)}/${Math.round(got.stands)}`}`);
    fs.writeFileSync(path.join(into, `${only}-${name}-${run}`.replaceAll(' ', '_') + '.cpuprofile'), JSON.stringify(profile));
  }
  await browser.close();
  await server.close();
}
