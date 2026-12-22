import { test, expect } from '@playwright/test';

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
const laptop = { viewport: { width: 1440, height: 900 } };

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

test.describe('Home on a phone', () => {
  test.use(phone);

  test("Gainers, Losers and Volume sort What's moving; Deposit opens the sheet over Home", async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/home');
    expect(await limeKeys(page), 'one lime key on Home').toBe(1);
    // Catches: the hero's unit drawn at the balance's 32px instead of the drawing's 17px head size, so Fees' USDC ran into
    // the line under it; app-values.mjs judges that a size is a token, not which token.
    const unit = page.locator('[data-hero] .app-hero__cur').first();
    await expect(unit).toHaveText('USDC');
    expect(await unit.evaluate((node) => getComputedStyle(node).fontSize), "the hero's unit is the head size").toBe('17px');
    const moving = page.getByRole('list', { name: "What's moving" });
    const first = moving.getByRole('listitem').first();
    await expect(first).toContainText('SOL-PERP');
    const sort = page.getByRole('group', { name: 'Sort markets' });
    await sort.getByRole('button', { name: 'Losers', exact: true }).click();
    await expect(first).toContainText('xyz:TSLA-PERP');
    await sort.getByRole('button', { name: 'Volume', exact: true }).click();
    await expect(first).toContainText('BTC-PERP');
    await expect(sort.getByRole('button', { pressed: true })).toHaveText('Volume');

    await page.getByRole('group', { name: 'Quick actions' }).getByRole('button', { name: 'Deposit', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Move money' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Move money' }).getByRole('tab', { selected: true })).toHaveText('Deposit');
    expect(errors, 'no page error').toEqual([]);
  });

  test('the chart turns at under 35% of its points (a raw walk turns at about half)', async ({ page }) => {
    await page.goto('/#/home');
    const flips = await page
      .getByRole('img', { name: 'Balance chart, TEST' })
      .locator('[data-line]')
      .evaluate((l) => {
        const ys = l
          .getAttribute('d')
          .match(/[-\d.]+ [-\d.]+/g)
          .map((s) => Number(s.split(' ')[1]));
        let f = 0;
        for (let i = 2; i < ys.length; i++) if (Math.sign(ys[i] - ys[i - 1]) !== Math.sign(ys[i - 1] - ys[i - 2])) f++;
        return f / (ys.length - 2);
      });
    expect(flips).toBeLessThan(0.35);
  });
});

test.describe('Home on a laptop', () => {
  test.use(laptop);

  test('the chart answers the pointer and rests when it leaves; Ctrl K opens search and Esc closes it', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/#/home');
    expect(await limeKeys(page), 'one primary action on Home').toBe(1);
    await expect(page.getByRole('group', { name: 'Quick actions' }).getByRole('button', { name: 'Deposit', exact: true })).toHaveClass(
      /app-act--lime/,
    );
    const trade = page.getByRole('banner').getByRole('link', { name: 'Trade', exact: true });
    await expect(trade).toBeVisible();
    await expect(trade).toHaveAttribute('href', '#/trade');
    const hero = page.locator('[data-hero]');
    const rest = await hero.textContent();
    const chart = page.getByRole('img', { name: 'Balance chart, TEST' });
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
    await expect(hero).not.toHaveText(rest);
    await expect(chart.getByRole('status')).toBeVisible();
    await page.mouse.move(box.x + box.width / 2, box.y - 120);
    await expect(hero).toHaveText(rest);
    await expect(chart.getByRole('status')).toHaveCount(0);

    await page.getByRole('main').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('Control+k');
    await expect(page.getByRole('dialog', { name: 'Search' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0);
    expect(errors, 'no page error').toEqual([]);
  });
});

test.describe('The tools family on a phone and a laptop', () => {
  // Catches: the uptime strip squeezing 90 bars onto a phone or dropping days a reader counts, a whole-app state with no
  // key or two, and the laptop grid stacking its two columns; app-values.mjs judges values, not layout, and no other
  // test draws these parts.
  test('Status keeps 90 days for a reader and shows 60 on a phone; Not found offers one key; the laptop sets two columns', async ({
    browser,
  }) => {
    const p = await browser.newPage(phone);
    const errors = watchErrors(p);
    await p.goto('/#/status');
    const strip = p.getByRole('list', { name: 'Uptime, 90 days: Trading desk' });
    await expect(strip.locator('li')).toHaveCount(90);
    expect(await strip.evaluate((s) => [...s.children].filter((d) => d.getBoundingClientRect().width > 0).length)).toBe(60);
    expect(await p.evaluate(() => document.documentElement.scrollWidth), 'no sideways scroll').toBeLessThanOrEqual(390);
    await p.goto('/#/not-found');
    await expect(p.getByRole('heading', { level: 1, name: 'Not found' })).toBeVisible();
    expect(await limeKeys(p), 'Go home is the one lime key').toBe(1);
    await expect(p.getByRole('link', { name: 'Go home' })).toBeVisible();
    expect(errors, 'no page error').toEqual([]);
    await p.close();

    const l = await browser.newPage(laptop);
    await l.goto('/#/status');
    const components = await l.getByRole('region', { name: 'Components' }).boundingBox();
    const maintenance = await l.getByRole('region', { name: 'Scheduled maintenance' }).boundingBox();
    expect(maintenance.x, 'maintenance sits right of Components').toBeGreaterThanOrEqual(components.x + components.width);
    expect(Math.abs(maintenance.y - components.y), 'the two columns start level').toBeLessThan(2);
    await l.close();
  });
});
