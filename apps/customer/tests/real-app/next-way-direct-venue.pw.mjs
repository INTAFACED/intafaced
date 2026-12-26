// World: book, restart
import { test, expect } from './journey.mjs';
import { openToTrade } from './next-front.mjs';
import { frontVenue } from './next-front-checks.mjs';
import { wallet } from './next-venue.mjs';

const run = frontVenue('way-direct');

// Measures the first press on Home for somebody who starts straight on the desk, on a line of 25 Mbit/s with 40 ms.
test('the first press from the desk', async ({ page }) => {
  test.setTimeout(200_000);
  const { privateKey } = await wallet('BTC-PERP');
  await openToTrade(page, run.read().listed, privateKey);
  const line = await page.context().newCDPSession(page);
  await line.send('Network.enable');
  await line.send('Network.setCacheDisabled', { cacheDisabled: true });
  await line.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 40,
    downloadThroughput: 3_125_000,
    uploadThroughput: 1_250_000,
  });
  for (const [width, height] of [
    [1536, 730],
    [1536, 730],
    [1536, 730],
    [1710, 980],
  ]) {
    await page.setViewportSize({ width, height });
    await page.goto('/trade/futures');
    await page.locator('.summit .orderForm input:visible').first().waitFor({ timeout: 60_000 });
    await page.waitForTimeout(5000);
    await page.evaluate(() => {
      const over = [...document.body.children].find((e) => e.querySelector(':scope > canvas') && e.style.zIndex === '100');
      window.__t = {};
      addEventListener('pointerdown', (e) => (window.__t.p = e.timeStamp), true);
      new MutationObserver(() => {
        if (!over.hidden) window.__t.start ??= performance.now();
        else if (window.__t.start) window.__t.end ??= performance.now();
      }).observe(over, { attributes: true, attributeFilter: ['hidden'] });
    });
    await page.mouse.move(40, 16);
    await page.mouse.down();
    await page.mouse.up();
    await page.waitForFunction(() => window.__t.end, null, { timeout: 30_000 });
    const { p, start, end } = await page.evaluate(() => window.__t);
    console.log(`WAYTIME direct ${width}x${height} answers after ${Math.round(start - p)} ms, rests after ${Math.round(end - p)} ms`);
    expect(end).toBeGreaterThan(start);
  }
});
