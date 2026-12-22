import { expect, test } from '@playwright/test';
import { openTradeDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
useDemoNode();
const later = (ms) => new Promise((done) => setTimeout(done, ms));
for (const [name, gap, mouse] of [['keys at once', 0, false], ['keys at a person\'s pace', 90, false], ['mouse', 60, true]])
  test('lane45 own box: ' + name, async ({ page }) => {
    test.setTimeout(240_000);
    await openTradeDesk(page, 1440, 900, async () => { await routeDeskSettings(page, 'trade.desk.layouts'); });
    const key = page.getByTestId('perps-chart').getByTestId('perps-chart-interval');
    await page.evaluate(() => {
      const log = (window.__log = []);
      const word = (el) => el?.dataset?.testid ?? el?.getAttribute?.('role') ?? el?.name ?? el?.tagName;
      for (const type of ['keydown', 'focusin', 'focusout', 'click']) document.addEventListener(type, (e) => log.push([Math.round(performance.now()), type, e.key ?? '', word(e.target), word(e.relatedTarget)].join(' ')), true);
      new MutationObserver((all) => { for (const m of all) { for (const n of m.addedNodes) if (n.querySelector?.('[data-testid="perps-chart-own-interval"]')) log.push(Math.round(performance.now()) + ' BOX IN'); for (const n of m.removedNodes) if (n.querySelector?.('[data-testid="perps-chart-own-interval"]')) log.push(Math.round(performance.now()) + ' BOX OUT'); } }).observe(document.body, { childList: true, subtree: true });
    });
    const box = page.getByTestId('perps-chart-own-interval');
    const field = box.getByRole('textbox');
    const missed = [];
    for (let i = 0; i < 40; i += 1) {
      await page.evaluate(() => { window.__log.length = 0; });
      if (mouse) {
        await key.click(); await page.getByTestId('perps-chart-interval-own').click();
      } else {
        await key.focus(); await later(gap); await page.keyboard.press('Enter');
        await expect(page.getByTestId('perps-chart-interval-own')).toBeVisible();
        await later(gap); await page.keyboard.press('End'); await later(gap); await page.keyboard.press('Enter');
      }
      await later(700);
      const [shown, focused] = [await box.count(), await field.evaluate((el) => el === document.activeElement, undefined, { timeout: 500 }).catch(() => false)];
      if (!shown || !focused) missed.push({ i, shown, focused, log: await page.evaluate(() => window.__log.slice()) });
      await page.keyboard.press('Escape'); await later(250); await page.keyboard.press('Escape'); await later(250);
    }
    console.log('LANE45OWN ' + JSON.stringify({ name, of: 40, missed: missed.length, first: missed.slice(0, 2) }));
  });
