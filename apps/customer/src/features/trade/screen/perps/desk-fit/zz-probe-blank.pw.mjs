import { writeFileSync } from 'node:fs';
import { node, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS;
const watch = () => {
  window.__log = [];
  let was = '';
  setInterval(() => {
    const panel = document.querySelector('.pd-box[data-box$=":positions"] , [data-testid="perps-positions"]') ?? document.querySelector('[data-type="positions"]');
    const now = !panel ? 'no panel' : JSON.stringify({
      later: panel.querySelectorAll('.pd-later').length,
      rows: panel.querySelectorAll('[data-testid="venue-positions"] tr[data-symbol]').length,
      hidden: [...panel.querySelectorAll('[style*="display: none"]')].map((e) => (e.dataset.testid ?? e.className)),
      text: panel.querySelector('.pd-panel-body')?.innerText.replace(/\s+/g, ' ').slice(0, 90),
    });
    if (now !== was) window.__log.push([Math.round(performance.now()), now]);
    was = now;
  }, 50);
  new PerformanceObserver((list) => {
    for (const one of list.getEntries()) if (one.duration > 150) window.__log.push([Math.round(one.startTime), `long ${Math.round(one.duration)}`]);
  }).observe({ type: 'longtask', buffered: true });
};
for (const [width, connect] of [[1440, true], [2560, true], [5120, true], [2560, false], [5120, false]])
  test(`probe ${width} ${connect}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1440 });
    await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: { code: 'perps_fit.no_answer', message: 'none' } });
    await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
    });
    await publishLiveFigures(page);
    await page.addInitScript(watch);
    const files = [];
    const t0 = Date.now();
    page.on('request', (r) => /\.(js|css)$/.test(r.url()) && files.push([Date.now() - t0, 'ask', r.url().split('/').pop()]));
    page.on('requestfinished', (r) => /\.(js|css)$/.test(r.url()) && files.push([Date.now() - t0, 'got', r.url().split('/').pop()]));
    await page.goto('/trade/futures');
    const nav = Date.now() - t0;
    const key = page.getByTestId('perps-ticket').first().getByRole('button', { name: 'Connect Demo Wallet' });
    await key.waitFor({ timeout: 40_000 });
    let clicked = null;
    if (connect) {
      await key.click();
      clicked = [Date.now() - t0, await page.evaluate(() => Math.round(performance.now()))];
      const sheet = page.getByRole('button', { name: 'Continue in wallet' });
      const real = page.getByTestId('venue-ticket').first();
      await expect(sheet.or(real).first()).toBeVisible({ timeout: 30_000 });
      if (await sheet.isVisible()) await sheet.click();
    }
    await page.waitForTimeout(12_000);
    const log = await page.evaluate(() => window.__log);
    const text = [`${width} ${connect} nav ${nav} clicked ${clicked}`, ...log.map(([at, what]) => `${at} ${what}`), '-- files', ...files.filter((f) => f[0] > (clicked ? clicked[0] - 50 : 0)).map((f) => f.join(' '))].join('\n');
    console.log(text);
    writeFileSync(`${shots}/probe-${width}-${connect}.log`, text);
    await page.screenshot({ path: `${shots}/probe-${width}-${connect}.png` });
  });
