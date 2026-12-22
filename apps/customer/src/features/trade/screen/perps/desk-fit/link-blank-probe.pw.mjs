import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openLinkedDesk } from '../testing/link-desk.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
for (const [width, height, wait] of [
  [1440, 900, 0],
  [1440, 900, 250],
  [5120, 1440, 0],
])
  test(`blank ${width} candles ${wait} ms`, async ({ page }) => {
    test.setTimeout(120_000);
    await openLinkedDesk(page, width, height);
    if (wait)
      await page.route(/candles/, async (route) => {
        await new Promise((done) => setTimeout(done, wait));
        await route.fallback();
      });
    for (const symbol of ['ETH-PERP', 'BTC-PERP', 'ETH-PERP']) {
      await page.evaluate(() => {
        window.seen = [];
        const start = performance.now();
        const read = () => {
          const host = document.querySelector('[data-testid="perps-chart"] [data-testid="pc-host"]');
          const canvas = host?.querySelector('canvas');
          let ink = 0;
          for (const one of host?.querySelectorAll('canvas') ?? []) {
            if (one.width < 300 || one.height < 200) continue;
            const small = document.createElement('canvas');
            small.width = 64;
            small.height = 40;
            const ctx = small.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(one, 0, 0, 64, 40);
            const px = ctx.getImageData(0, 0, 64, 40).data;
            for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 20 && Math.abs(px[i] - px[i + 1]) > 40) ink += 1;
          }
          const row = [Math.round(performance.now() - start), document.querySelector('[data-testid="perps-chart"] input.chart-symbol')?.value ?? null, Boolean(canvas), ink > 5];
          const last = window.seen.at(-1);
          if (!last || last[1] !== row[1] || last[2] !== row[2] || last[3] !== row[3]) window.seen.push(row);
          if (performance.now() - start < 4000) requestAnimationFrame(read);
          else window.seen.push('end');
        };
        read();
      });
      await page.getByTestId('venue-positions').locator(`tbody tr[data-symbol="${symbol}"] [data-cell="mark"]`).first().click();
      await expect.poll(() => page.evaluate(() => window.seen.at(-1))).toBe('end');
      console.log('BLANK passed', width, wait, symbol, JSON.stringify(await page.evaluate(() => window.seen)));
    }
  });
