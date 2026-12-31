// Throwaway: what each room asks that the recording doesn't answer.
import fs from 'node:fs'; import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs'; import { SIZES } from './screens.mjs';
const { chromium } = await import('@playwright/test'); fs.mkdirSync('/tmp/pics', { recursive: true });
// oxlint-disable-next-line garden/no-wait-for-timeout -- a look at a room at rest: nothing in it says that nothing more comes
const rest = (page) => page.waitForTimeout(9000);
await Promise.all(['/home', '/trade/futures', '/money', '/trade'].map(async (at) => {
  const recording = readRecording(), server = await replay({ dist: '/tmp/fix', recording, now: Date.now, wait: 40 }), browser = await openBrowser(chromium, { args: believes() });
  const context = await browser.newContext({ ...SIZES.laptop, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] } }), page = await context.newPage();
  server.asVisitor(false); const prices = livePrices(page, recording, Date.now); await prices.ready; await page.goto(at); await rest(page);
  console.log('LOOK', at, (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 1400)); for (const x of server.missing.keys()) console.log('MISSING', at, x.slice(0, 220));
  await page.screenshot({ path: `/tmp/pics/look${at.replaceAll('/', '-')}.png` }); await browser.close(); await server.close();
}));
