// Throwaway: a room as the recorded answers draw it.
import fs from 'node:fs'; import { believes, livePrices, openBrowser, readRecording, replay } from './replay.mjs'; import { SIZES } from './screens.mjs';
const { chromium } = await import('@playwright/test'); fs.mkdirSync('/tmp/pics', { recursive: true });
for (const [name, file] of [['new', undefined], ['main', '/tmp/main-recording.txt']]) for (const at of ['/money', '/home']) {
  const recording = readRecording(file), server = await replay({ dist: '/tmp/fix', recording, now: Date.now, wait: 40 }), browser = await openBrowser(chromium, { args: believes() });
  const context = await browser.newContext({ ...SIZES.laptop, baseURL: server.origin, locale: 'en-US', timezoneId: 'UTC', storageState: { cookies: [], origins: [{ origin: server.origin, localStorage: [{ name: 'intafaced.next.around', value: 'seen' }] }] } }), page = await context.newPage();
  server.asVisitor(false); const prices = livePrices(page, recording, Date.now); await prices.ready; await page.goto(at); await page.waitForTimeout(9000);
  console.log('LOOK', name, at, (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 900)); console.log('MISSING', name, at, [...server.missing.keys()].map((x) => x.slice(0, 110)).join(' | '));
  await page.screenshot({ path: `/tmp/pics/look-${name}${at.replace('/', '-')}.png` }); await browser.close(); await server.close();
}
