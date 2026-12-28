// Why some returning visits see no picture: when each step of it was done. node why.mjs <build>
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { livePrices } from '../apps/customer/speed/replay.mjs';
import { recording, serve } from './server.mjs';
const b = await chromium.launch({ channel: process.env.CI ? 'chrome' : undefined, args: ['--disable-background-networking'] }), server = await serve(process.argv[2], { visitor: false });
const probe = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8').replace('__THEN__', String(recording.at)).replace('__LIGHT__', 'true');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const c = await b.newContext({ viewport: { width: 1536, height: 730 }, deviceScaleFactor: 1.25, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC' });
const watch = () => {
  const log = (window.__why = []), say = (what) => log.push(`${what} ${Math.round(performance.now())}`);
  let frame;
  Object.defineProperty(window, '__ifcFrame', {
    configurable: true,
    get: () => frame,
    set(is) {
      frame = is;
      say('frame');
      const unpack = is.unpack;
      is.unpack = (note) => { const got = unpack(note); if (!got.told) { got.told = true; say('unpack'); got.here.then(() => say('unpacked'), (e) => say('unpack failed ' + e)); } return got; };
      for (const name of ['said', 'over', 'shown', 'known', 'touched']) { let v = is[name]; Object.defineProperty(is, name, { configurable: true, get: () => v, set(x) { if (x !== v) say(name === 'known' ? 'listens' : `${name}=${x}`); v = x; if (name === 'said' || name === 'over') say(`note ${!!is.own(is.who, 'last-picture')} sign ${JSON.parse(is.own(is.who, 'last-picture') ?? '{}').sign === is.sign(is.who)}`); } }); }
    },
  });
  addEventListener('resize', () => say(`resize ${innerWidth}x${innerHeight}x${devicePixelRatio}`));
};
async function open(ms) {
  const p = await c.newPage();
  await livePrices(p, recording, () => recording.at).ready;
  await p.addInitScript(probe);
  await p.addInitScript(watch);
  await p.goto('/trade/futures', { waitUntil: 'commit' });
  await p.waitForFunction(() => window.__m?.at.candles && window.__m.at.money, null, { timeout: 90000, polling: 200 });
  await wait(ms);
  return p;
}
let p = await open(5000);
for (let n = 0; n < 20; n++) {
  await p.evaluate(async () => {
    const had = localStorage[Object.keys(localStorage).find((k) => k.endsWith('.last-picture'))], t = performance.now(), now = () => localStorage[Object.keys(localStorage).find((k) => k.endsWith('.last-picture'))];
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    while ((!now() || now() === had) && performance.now() - t < 20000) await new Promise((r) => setTimeout(r, 50));
  });
  await p.goto('about:blank'); await p.close();
  p = await open(4500);
  console.log(n, (await p.evaluate(() => [...window.__why, 'desk ' + Math.round(window.__m.at['desk seen'] ?? 0), ...performance.getEntriesByType('mark').filter((e) => /desk-frame/.test(e.name)).map((e) => e.name + ' ' + Math.round(e.startTime))])).join(' | '));
}
await b.close(); server.close(); process.exit(0);
