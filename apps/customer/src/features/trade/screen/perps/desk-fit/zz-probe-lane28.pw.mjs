import { writeFileSync } from 'node:fs';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { rawDigits, routeTradingVenue, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS ?? '.';

for (const [width, height] of [[1440, 900], [5120, 1440]])
  test(`trader hour ${width}`, async ({ page }) => {
    test.setTimeout(500_000);
    const log = [];
    let n = 0;
    const step = async (name, act) => {
      n += 1;
      let said = 'ok';
      try {
        await act();
      } catch (error) {
        said = String(error).replace(/\x1b\[[0-9;]*m/g, '').slice(0, 900);
      }
      const raw = await rawDigits(page).catch((e) => String(e));
      const dialogs = await page.locator('dialog:modal').allInnerTexts().catch(() => []);
      const toasts = await page.locator('[data-slot="toast"]').allInnerTexts().catch(() => []);
      const ticket = await page.getByTestId('perps-ticket').first().innerText({ timeout: 1500 }).catch(() => 'no ticket');
      const fields = await page.getByTestId('perps-ticket').first().locator('input').evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? one.name ?? one.id) + '=' + one.value)).catch(() => []);
      const keys = await page.getByTestId('perps-ticket').first().getByRole('button').allInnerTexts().catch(() => []);
      log.push({ n, name, said, raw, dialogs, toasts, ticket, fields, keys });
      await page.screenshot({ path: `${shots}/hour-${width}-${String(n).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-')}.png`, animations: 'disabled' }).catch(() => {});
      writeFileSync(`${shots}/hour-${width}.txt.png`, JSON.stringify(log, null, 1));
    };
    let venue;
    await openDesk(page, width, height, async () => {
      await publishLiveFigures(page);
      venue = await routeTradingVenue(page);
    });
    const ticket = page.getByTestId('perps-ticket').first();
    const size = ticket.getByRole('textbox', { name: /^Size/ });
    const modal = page.locator('dialog:modal');
    await step('open', () => expect(page.getByTestId('venue-positions').first()).toBeVisible({ timeout: 30_000 }));
    await step('type size and stop', async () => {
      await size.fill('0.01');
      const stop = ticket.getByRole('textbox', { name: /stop loss/i }).first();
      await stop.fill('55000', { timeout: 5_000 });
    });
    await step('review', async () => {
      await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
      await expect(page.getByTestId('venue-review')).toBeVisible();
    });
    await step('confirm', async () => {
      await page.getByTestId('venue-review').getByRole('button', { name: /^(Add to|Open|Make)/ }).click({ timeout: 5_000 });
      await signInWallet(page);
      await expect(page.locator('[data-slot="toast"]').first()).toBeVisible({ timeout: 10_000 });
    });
    await step('second signature for the stop', async () => {
      await signInWallet(page);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    });
    await step('close review', async () => {
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
    });
    const btc = page.getByTestId('venue-positions').first().locator('tr[data-symbol="BTC-PERP"]');
    const orders = async () => writeFileSync(`${shots}/venue-${width}.txt.png`, JSON.stringify({ sent: venue.sent, positions: venue.positions, orders: venue.orders.length }, null, 1));
    await step('size again', () => size.fill('0.02'));
    await step('close by row', async () => {
      await btc.getByTestId('venue-close').getByRole('button', { name: /^Close/ }).click({ timeout: 5_000 });
      await expect(page.getByTestId('venue-close-review')).toBeVisible({ timeout: 10_000 });
    });
    await step('confirm close by row', async () => {
      await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close' }).click({ timeout: 5_000 });
      await signInWallet(page);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
    });
    await step('after close', async () => {
      await page.keyboard.press('Escape');
      await expect(modal).toHaveCount(0);
      await orders();
    });
    await step('limit order', async () => {
      await ticket.getByRole('button', { name: 'Limit', exact: true }).click({ timeout: 5_000 });
      await size.fill('0.02');
      await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57000');
      await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
      await expect(page.getByTestId('venue-review')).toBeVisible();
    });
    await step('confirm limit', async () => {
      await page.getByTestId('venue-review').getByRole('button', { name: /^(Add to|Open|Make)/ }).click({ timeout: 5_000 });
      await signInWallet(page);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
      await page.keyboard.press('Escape');
    });
    await step('orders tab', () => page.getByTestId('venue-blotter').first().getByRole('button', { name: /orders/i }).first().click({ timeout: 5_000 }));
    await step('reverse', async () => {
      await page.getByTestId('venue-blotter').first().getByRole('button', { name: /positions/i }).first().click({ timeout: 5_000 });
      await page.getByRole('button', { name: /^Reverse/ }).first().click({ timeout: 5_000 });
      await expect(page.getByTestId('reverse-cost')).toBeVisible({ timeout: 10_000 });
    });
    await step('leave reverse', () => page.keyboard.press('Escape'));
    await step('protect', async () => {
      await page.getByRole('button', { name: /^(Protect|Exits|TP\/SL|Stop)/ }).first().click({ timeout: 5_000 });
      await expect(modal).toHaveCount(1);
    });
    await step('leave protect', () => page.keyboard.press('Escape'));
    await step('flatten', async () => {
      const flatten = page.getByTestId('venue-flatten').first().getByRole('button', { name: 'Flatten everything', exact: true });
      await flatten.hover({ timeout: 5_000 });
      await page.mouse.down();
      await expect(page.getByTestId('venue-flatten-review')).toBeVisible({ timeout: 10_000 });
      await page.mouse.up();
    });
    await step('confirm flatten', async () => {
      await page.getByTestId('venue-flatten-review').getByRole('button', { name: 'Confirm flatten', exact: true }).click({ timeout: 5_000 });
      for (let i = 0; i < 4; i += 1) await signInWallet(page).catch(() => {});
      await expect(page.getByTestId('venue-flatten-verdict').first()).toBeVisible({ timeout: 20_000 });
    });
    await step('after flatten', orders);
    await step('command window buy', async () => {
      await page.keyboard.press('Control+k');
      const input = page.locator('.finder-dialog input[name=global-search]');
      await input.fill('buy 0.01 coins btc');
      await input.press('Enter');
      await expect(page.getByTestId('venue-review')).toBeVisible({ timeout: 10_000 });
    });
    await step('confirm command window buy', async () => {
      await page.getByTestId('venue-review').getByRole('button', { name: /^(Add to|Open|Make)/ }).click({ timeout: 5_000 });
      await signInWallet(page);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
      await page.keyboard.press('Escape');
    });
    await step('command window close', async () => {
      await size.fill('0.03');
      await page.keyboard.press('Control+k');
      const input = page.locator('.finder-dialog input[name=global-search]');
      await input.fill('close btc');
      await input.press('Enter');
      await expect(page.getByTestId('venue-close-review')).toBeVisible({ timeout: 10_000 });
    });
    await step('confirm command window close', async () => {
      await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close' }).click({ timeout: 5_000 });
      await signInWallet(page);
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
      await page.keyboard.press('Escape');
    });
    await step('blotter tabs', async () => {
      const tabs = page.getByTestId('venue-blotter').first().locator('[role="tab"], .bl-tabs button, nav button');
      const found = [];
      for (let i = 0; i < Math.min(await tabs.count(), 14); i += 1) {
        const tab = tabs.nth(i);
        const name = (await tab.innerText().catch(() => '')).trim();
        await tab.click({ timeout: 2_000 }).catch(() => {});
        await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});
        found.push([name, await rawDigits(page)]);
        await page.screenshot({ path: `${shots}/hour-${width}-tab-${i}.png` });
      }
      log.push({ tabs: found });
    });
    await orders();
  });
