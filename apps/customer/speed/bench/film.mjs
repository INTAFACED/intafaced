// Films a few presses, so that an eye can see whether anything jumps. Not a time.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { believes, livePrices, openBrowser, readRecording, replay } from '../replay.mjs';
import { press, SCREENS, SIZES } from '../screens.mjs';
const [dist, only, into, ...names] = process.argv.slice(2);
const recording = readRecording();
const size = only.split(' ')[0];
const screen = SCREENS[size].find((o) => `${size} ${o.name}` === only);
fs.mkdirSync(into, { recursive: true });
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
await page.goto(screen.path, { waitUntil: 'commit' });
await page.waitForFunction(
  (w) => w.every((one) => new RegExp(one).test(document.body?.innerText ?? '')),
  screen.stands.map((o) => o.source),
  { timeout: 60000, polling: 250 },
);
await new Promise((d) => setTimeout(d, 7000));
const cdp = await context.newCDPSession(page);
for (const name of names) {
  const step = screen.presses.find((s) => s[0] === name);
  const shots = [];
  const take = (e) => {
    shots.push([Date.now(), e.data]);
    void cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId });
  };
  cdp.on('Page.screencastFrame', take);
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 60, everyNthFrame: 1 });
  await new Promise((d) => setTimeout(d, 300));
  const at = Date.now();
  await press(page, step, size);
  ['marks', 'book', 'trades'].forEach((ch) => prices.next(ch));
  await new Promise((d) => setTimeout(d, 1600));
  await cdp.send('Page.stopScreencast');
  cdp.off('Page.screencastFrame', take);
  for (const [t, data] of shots)
    fs.writeFileSync(
      `${into}/${only.replace(' ', '-')}-${name.replaceAll(' ', '-')}-${String(t - at).padStart(5, '0')}.jpg`,
      Buffer.from(data, 'base64'),
    );
  await page.screenshot({ path: `${into}/${only.replace(' ', '-')}-${name.replaceAll(' ', '-')}-end.png` });
  await new Promise((d) => setTimeout(d, 600));
}
await browser.close();
process.exit(0);
