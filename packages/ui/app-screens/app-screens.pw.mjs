import { test, expect } from '@playwright/test';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };

const limeKeys = (page) =>
  page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--app-key)';
    document.querySelector('[data-system="app"]').append(probe);
    const lime = getComputedStyle(probe).color;
    probe.remove();
    return [...document.querySelectorAll('button, a, span')].filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(el).backgroundColor === lime;
    }).length;
  });

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

test.describe('Money and Move money on a phone', () => {
  test.use(phone);

  test('Deposit opens Move money at Deposit, types, moves and ends on a receipt', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/money');
    await page.evaluate(() => document.fonts.ready);
    expect(await limeKeys(page), 'one lime key on Money').toBe(1);

    await page.getByRole('group', { name: 'Move money' }).getByRole('button', { name: 'Deposit', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Move money' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('tab', { selected: true })).toHaveText('Deposit');
    expect(await limeKeys(page), 'under a sheet, no lime key until there is a move').toBe(0);

    const pad = sheet.getByRole('group', { name: 'Keypad' });
    for (const k of ['1', '2', '0']) await pad.getByRole('button', { name: k, exact: true }).click();
    await expect(sheet.getByLabel('Amount', { exact: true })).toHaveText('120USDC');
    const go = sheet.getByRole('button', { name: 'Deposit 120.00 USDC', exact: true });
    await expect(go).toBeVisible();
    const box = await go.boundingBox();
    expect(box.width, 'the last step is the one full-width key').toBeGreaterThan(390 - 2 * 16 - 1);
    expect(await limeKeys(page), "the sheet's key is the one lime key").toBe(1);

    await sheet.getByRole('tab', { name: 'Withdraw', exact: true }).click();
    await expect(sheet.getByRole('list', { name: 'Route' }).getByRole('listitem').first()).toContainText('Trading account');
    for (const k of ['9', '0', '0', '0']) await pad.getByRole('button', { name: k, exact: true }).click();
    await expect(sheet.getByRole('button', { name: /^Withdraw / })).toHaveCount(0);
    for (let i = 0; i < 4; i++) await pad.getByRole('button', { name: 'Delete', exact: true }).click();
    await sheet.getByRole('button', { name: 'Withdraw 120.00 USDC', exact: true }).click();

    const receipt = page.getByRole('dialog', { name: 'Receipt' });
    await expect(receipt.getByRole('heading', { name: 'Withdrawn to your wallet' })).toBeVisible();
    await expect(receipt.getByText(/^Completed, \d\d:\d\d WITA$/)).toBeVisible();
    const lines = await receipt.locator('dl > div').evaluateAll((ds) => ds.map((d) => Math.round(d.getBoundingClientRect().height)));
    expect(lines.length).toBeGreaterThanOrEqual(5);
    expect(
      lines.every((h) => h === 40),
      `receipt lines are 40 high: ${lines.join('/')}`,
    ).toBe(true);
    const back = receipt.getByRole('button', { name: 'Back to Money', exact: true });
    await expect(back).toBeVisible();
    await expect(receipt.getByRole('button', { name: /^Back/ })).toHaveCount(1);
    expect(await limeKeys(page), 'the receipt has no lime key').toBe(0);

    await receipt.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(errors, 'no page error').toEqual([]);
  });
});
