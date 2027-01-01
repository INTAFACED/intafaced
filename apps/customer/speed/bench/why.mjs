import { chromium } from '@playwright/test';
import { livePrices, openBrowser, readRecording, replay } from '../replay.mjs';
import { SCREENS, SIZES } from '../screens.mjs';
const [dist, only, shot] = process.argv.slice(2);
const recording = readRecording();
const size = only.split(' ')[0];
const screen = SCREENS[size].find((o) => `${size} ${o.name}` === only);
const server = await replay({ dist, recording, now: Date.now });
setInterval(() => server.letGo(), 5).unref();
const browser = await openBrowser(chromium, {});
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
page.on('pageerror', (e) => console.log('ERR', e.message.slice(0, 200)));
await page.goto(screen.path);
await new Promise((d) => setTimeout(d, 8000));
const text = await page.evaluate(() => document.body.innerText);
for (const one of screen.stands) console.log(one.test(text), String(one));
console.log(text.slice(0, 2500));
if (shot) await page.screenshot({ path: shot });
for (const [k, n] of server.missing) console.log(n, k.slice(0, 260));
await browser.close();
await server.close();
