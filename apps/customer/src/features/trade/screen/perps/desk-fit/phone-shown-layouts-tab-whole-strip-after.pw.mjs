import { node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 390x844: the shown layout’s tab is whole in the strip after a switch and when the desk opens on it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('DBG console', m.type(), m.text().slice(0, 1500)));
  page.on('pageerror', (e) => console.log('DBG pageerror', String(e.stack ?? e).slice(0, 2500)));
  page.on('crash', () => console.log('DBG crash'));
  page.on('framenavigated', (f) => f === page.mainFrame() && console.log('DBG nav', f.url()));
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const layouts = page.getByRole('navigation', { name: 'Layouts' });
  await expect(layouts.locator('[aria-current="true"]')).toHaveCount(1);
  const shown = () =>
    layouts.evaluate((strip) => {
      const tab = strip.querySelector('[aria-current="true"]').parentElement.getBoundingClientRect();
      const box = strip.getBoundingClientRect();
      return {
        name: strip.querySelector('[aria-current="true"]').textContent,
        whole: tab.left >= box.left - 0.5 && tab.right <= box.right + 0.5,
      };
    });
  const tabs = await layouts.locator('.tab-main').allTextContents();
  const last = tabs.at(-1);
  expect(tabs.length).toBeGreaterThan(2);
  await page.mouse.click(5, 400);
  await page.keyboard.press(`Alt+Digit${tabs.length}`);
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  await page.reload();
  await Promise.race([connectDeskWallet(page), new Promise((_, no) => setTimeout(() => no(new Error('connect took 20 s')), 20_000))]).catch(async (e) => {
      console.log('DBG click failed', String(e).slice(0, 400));
      const said = await Promise.race([
        page.evaluate(() => document.body.innerText.slice(0, 1500) + ' ||| ' + document.querySelectorAll('[data-testid="perps-layouts"]').length + ' strips, phone tabs ' + document.querySelectorAll('[data-testid="perps-phone-tabs"]').length + ' html ' + document.body.innerHTML.length),
        new Promise((done) => setTimeout(() => done('PAGE FROZEN'), 5_000)),
      ]);
      console.log('DBG body', said);
      throw e;
    });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect.poll(shown, { timeout: 10_000 }).toEqual({ name: last, whole: true });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/shown-tab-390.png` });
});
