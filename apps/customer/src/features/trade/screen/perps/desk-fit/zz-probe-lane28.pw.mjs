import { writeFileSync } from 'node:fs';
import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { rawDigits, routeTradingVenue, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS ?? '.';

const walk = (page, name, width) => {
  const log = [];
  let n = 0;
  return async (what, act) => {
    n += 1;
    let said = 'ok';
    try {
      await act();
    } catch (error) {
      said = String(error)
        .replace(/\x1b\[[0-9;]*m/g, '')
        .slice(0, 700);
    }
    const raw = await rawDigits(page).catch(() => ['gone']);
    const dialogs = await page
      .locator('dialog:modal')
      .allInnerTexts()
      .catch(() => []);
    const toasts = await page
      .locator('[data-slot="toast"]')
      .allInnerTexts()
      .catch(() => []);
    const ticket = await page
      .getByTestId('perps-ticket')
      .first()
      .innerText({ timeout: 1500 })
      .catch(() => 'no ticket');
    const fields = await page
      .getByTestId('perps-ticket')
      .first()
      .locator('input')
      .evaluateAll((all) => all.map((one) => (one.getAttribute('aria-label') ?? one.name ?? one.id) + '=' + one.value))
      .catch(() => []);
    log.push({ n, name: what, said, raw, dialogs, toasts, ticket, fields });
    await page
      .screenshot({
        path: `${shots}/${name}-${width}-${String(n).padStart(2, '0')}-${what.replace(/[^a-z0-9]+/gi, '-')}.png`,
        animations: 'disabled',
      })
      .catch(() => {});
    writeFileSync(`${shots}/${name}-${width}.txt.png`, JSON.stringify(log, null, 1));
  };
};
const open = async (page, width, height) => {
  let venue;
  await openDesk(page, width, height, async () => {
    await publishLiveFigures(page);
    venue = await routeTradingVenue(page);
  });
  await expect(page.getByTestId('venue-positions').first()).toBeVisible({ timeout: 30_000 });
  const ticket = page.getByTestId('perps-ticket').first();
  return {
    venue,
    ticket,
    size: ticket.getByRole('textbox', { name: /^Size/ }),
    stop: ticket.getByRole('textbox', { name: /stop loss/i }).first(),
    btc: page.getByTestId('venue-positions').first().locator('tr[data-symbol="BTC-PERP"]'),
    review: page.getByTestId('venue-review'),
    blotter: page.getByTestId('venue-blotter').first(),
  };
};
const T = { timeout: 6_000 };

for (const [width, height] of [
  [1440, 900],
  [5120, 1440],
]) {
  test(`walk order ${width}`, async ({ page }) => {
    test.setTimeout(170_000);
    const { venue, ticket, size, stop, btc, review } = await open(page, width, height);
    const step = walk(page, 'order', width);
    await step('open', async () => {});
    await step('market with a stop', async () => {
      await ticket.getByRole('button', { name: 'Market', exact: true }).click(T);
      await size.fill('0.01', T);
      await stop.fill('55000', T);
    });
    await step('review', async () => {
      await ticket.getByRole('button', { name: 'Review long' }).click(T);
      await expect(review).toBeVisible();
    });
    await step('sent', async () => {
      await review.getByRole('button', { name: /^(Add to|Open|Make)/ }).click(T);
      await signInWallet(page, venue, async () => venue.orders.some((one) => one.trigger));
    });
    await step('after', async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog:modal')).toHaveCount(0);
    });
    await step('close review', async () => {
      await btc
        .getByTestId('venue-close')
        .getByRole('button', { name: /^Close \d+%$/ })
        .click(T);
      await expect(page.getByTestId('venue-close-review')).toBeVisible(T);
    });
    await step('closed', async () => {
      await page.getByTestId('venue-close-review').getByRole('button', { name: 'Confirm close' }).click(T);
      await signInWallet(page, venue, async () => !venue.positions.some((one) => one.symbol === 'BTC-PERP'));
    });
    await step('after close', async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog:modal')).toHaveCount(0);
      await expect(btc).toHaveCount(0);
    });
  });

  test(`walk dialogs ${width}`, async ({ page }) => {
    test.setTimeout(170_000);
    const { venue, ticket, size, btc, review, blotter } = await open(page, width, height);
    const step = walk(page, 'dialogs', width);
    const leave = async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog:modal')).toHaveCount(0, T);
    };
    await step('reverse', async () => {
      await btc.getByRole('button', { name: 'Reverse BTC-PERP' }).click(T);
      await expect(page.getByTestId('reverse-cost')).toBeVisible(T);
    });
    await step('leave reverse', leave);
    await step('exit orders', async () => {
      await btc.getByRole('button', { name: 'Exit orders BTC-PERP' }).click(T);
      await expect(page.locator('dialog:modal')).toHaveCount(1, T);
    });
    await step('leave exit orders', leave);
    await step('leverage', async () => {
      await ticket.getByRole('button', { name: 'Change', exact: true }).click(T);
      await expect(page.locator('dialog:modal')).toHaveCount(1, T);
    });
    await step('leave leverage', leave);
    await step('limit order', async () => {
      await size.fill('0.02', T);
      await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('57000', T);
      await ticket.getByRole('button', { name: 'Review long' }).click(T);
      await expect(review).toBeVisible(T);
    });
    await step('limit sent', async () => {
      await review.getByRole('button', { name: /^(Add to|Open|Make)/ }).click(T);
      const had = venue.orders.length;
      await signInWallet(page, venue, async () => venue.orders.length > had);
    });
    await step('open orders', async () => {
      await page.keyboard.press('Escape');
      await blotter.getByRole('button', { name: 'Open orders', exact: true }).click(T);
    });
    await step('edit order', async () => {
      await blotter
        .getByRole('button', { name: /^Edit order/ })
        .first()
        .click(T);
      await expect(page.getByTestId('venue-edit')).toBeVisible(T);
    });
    await step('leave edit', leave);
    await step('cancel order', async () => {
      await blotter
        .getByRole('button', { name: /^Cancel (order|Buy|Sell|0x)/ })
        .first()
        .click(T);
      await expect(page.locator('dialog:modal')).toHaveCount(1, T);
    });
    await step('leave cancel', leave);
  });

  test(`walk tabs and flatten ${width}`, async ({ page }) => {
    test.setTimeout(170_000);
    const { venue, blotter, size } = await open(page, width, height);
    const step = walk(page, 'tabs', width);
    for (const tab of ['Open orders', 'History', 'Funding', 'Calculator', 'Positions'])
      await step(tab, () => blotter.getByRole('button', { name: tab, exact: true }).click(T));
    const layouts = page.getByTestId('perps-layouts');
    for (const layout of ['Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Summit'])
      await step(layout, async () => {
        await layouts.getByRole('button', { name: layout, exact: true }).click(T);
        await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {});
      });
    await step('ctrl k buy', async () => {
      await page.keyboard.press('Control+k');
      const input = page.locator('.finder-dialog input[name=global-search]');
      await input.fill('buy 0.01 btc', T);
      await expect(page.locator('.finder-dialog .finder-results [role=option]').first()).toBeVisible(T);
    });
    await step('ctrl k buy enter', async () => {
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('venue-review')).toBeVisible(T);
    });
    await step('leave ctrl k buy', async () => {
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
    });
    await step('ctrl k close', async () => {
      await size.fill('0.03', T);
      await page.keyboard.press('Control+k');
      const input = page.locator('.finder-dialog input[name=global-search]');
      await input.fill('close btc', T);
      await expect(page.locator('.finder-dialog .finder-results [role=option]').first()).toBeVisible(T);
      await page.keyboard.press('Enter');
      await expect(page.locator('dialog:modal')).toHaveCount(1, T);
    });
    await step('leave ctrl k close', async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog:modal')).toHaveCount(0, T);
    });
    await step('flatten', async () => {
      const flatten = page.getByTestId('venue-flatten').first().getByRole('button', { name: 'Flatten everything', exact: true });
      await flatten.hover(T);
      await page.mouse.down();
      await expect(page.getByTestId('venue-flatten-review')).toBeVisible({ timeout: 10_000 });
      await page.mouse.up();
    });
    await step('flattened', async () => {
      await page.getByTestId('venue-flatten-review').getByRole('button', { name: 'Confirm flatten', exact: true }).click(T);
      await signInWallet(page, venue, async () => venue.positions.length === 0);
    });
    await step('after flatten', async () => {
      await page.keyboard.press('Escape');
      await expect(page.locator('dialog:modal')).toHaveCount(0, T);
    });
  });
}
