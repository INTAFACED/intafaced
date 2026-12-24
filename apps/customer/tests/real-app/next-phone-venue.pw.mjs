// World: book, restart
import { test, expect, devices } from './journey.mjs';
import { signIn } from './desk.mjs';
import { toUnits } from './stack.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { venueInfo, venueRecord } from './venue.mjs';
import { expectFront } from './next-front.mjs';
import { nextVenue, wallet, START } from './next-venue.mjs';
import { afterClosing } from './next-balances.mjs';

const phone = devices['iPhone 15'];
test.use({ ...phone, viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const coin = async (page) => {
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(page.locator('html')).toHaveAttribute('data-phone', '');
  await button(page.getByRole('navigation', { name: 'Rooms' }), 'Markets').tap({ timeout: 30_000 });
  await button(page.getByRole('region', { name: 'Markets', exact: true }), /^(Bitcoin|BTC)\b/).tap({ timeout: 30_000 });
};

async function allow(sheet, until, asked) {
  const names = ['Open your wallet', 'Allow trading', 'Agree to the fee', 'Allow stops'];
  const next = async () => {
    if ((await until.isVisible()) && (await until.isEnabled())) return 'ready';
    for (const name of names) {
      const step = button(sheet, name);
      if (!asked.has(name) && (await step.isVisible()) && (await step.isEnabled())) return name;
    }
    return null;
  };
  for (let i = 0; i <= names.length; i++) {
    let choice = null;
    await expect
      .poll(async () => (choice = await next()), {
        timeout: 30_000,
        message: 'Only a new permission or the final action can follow a grant',
      })
      .not.toBeNull();
    if (choice === 'ready') return;
    const grant = button(sheet, choice);
    // A late reply may replace the prompt as it scrolls into view. Only count a tap that was delivered.
    try {
      await grant.tap({ timeout: 5000 });
      asked.add(choice);
    } catch (e) {
      if ((await grant.isVisible()) || (await next()) === null) throw e;
    }
  }
  throw new Error('trading permission did not settle');
}
// Hold until the app takes the review. Only frames that were actually painted count toward its timer.
async function confirmOnce(page, control) {
  await expect(control).toBeEnabled({ timeout: 30_000 });
  await control.scrollIntoViewIfNeeded();
  await control.focus();
  await expect(control).toBeFocused();
  await expect(control).toBeEnabled();
  const sent = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/venue/submit', {
    timeout: 15_000,
  });
  await page.keyboard.down('Enter');
  try {
    await sent;
  } finally {
    await page.keyboard.up('Enter');
  }
}

// Catches: the phone authorising the wrong side, losing protection or charging again on a hold. The desk never opens the phone sheets.
test('on the phone a short keeps its stop and target until closed and the three totals agree', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  const { chainId } = await venueInfo();
  await installTestWallet(page, { privateKey, chainId });
  const { listed } = run.read();
  await signIn(page, listed, '/verification');
  await page.goto('/home');
  await expectFront(page, 'next');
  await expect(button(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(button(page, listed.handle)).toBeVisible({ timeout: 30_000 });
  await coin(page);
  await button(page, 'Short').tap({ timeout: 30_000 });
  const field = (name) => page.getByRole('textbox', { name });
  await field(/^Worth/).fill('600');
  await field('Stop, a price').fill('62000');
  await field('Target, a price').fill('57000');
  await field('Target, a price').blur();
  const asked = new Set();
  const review = button(page, 'Review');
  await allow(page.getByRole('dialog', { name: 'Short Bitcoin', exact: true }), review, asked);
  await review.tap();
  const hold = button(page, /^Hold to short BTC$/i);
  await allow(page.getByRole('dialog', { name: 'Short BTC', exact: true }), hold, asked);
  const sheet = page.getByRole('dialog').filter({ has: hold });
  await expect(sheet.getByText(/^Stop at 62,000/)).toBeVisible();
  await expect(sheet.getByText(/^Target at 57,000/)).toBeVisible();
  const size = (await sheet.getByText('Size', { exact: true }).locator('..').locator('b').innerText()).split(' ')[0];
  expect(toUnits(size)).toBeGreaterThan(0n);
  const record = async (path) => (await venueRecord(owner, path)).value;
  const entries = async () => (await record('/order-history')).filter(({ order }) => !order.reduceOnly && !order.trigger).length;
  expect(await entries()).toBe(0);
  await confirmOnce(page, hold);
  await expect
    .poll(async () => (await record('/positions')).map((p) => [p.symbol, p.side, toUnits(p.size)]), { timeout: 30_000 })
    .toEqual([['BTC-PERP', 'short', toUnits(size)]]);
  await expect
    .poll(
      async () =>
        (await record('/open-orders')).map((o) => [o.symbol, o.side, o.reduceOnly, o.trigger?.role, toUnits(o.trigger.price)]).sort(),
      { timeout: 30_000 },
    )
    .toEqual([
      ['BTC-PERP', 'buy', true, 'stop_loss', toUnits('62000')],
      ['BTC-PERP', 'buy', true, 'take_profit', toUnits('57000')],
    ]);
  await coin(page);
  await button(page, 'Close').tap({ timeout: 30_000 });
  const close = button(page, /^Hold to close BTC$/i);
  await allow(page.getByRole('dialog', { name: 'Close BTC', exact: true }), close, new Set());
  await expect(close).toBeEnabled();
  await confirmOnce(page, close);
  await expect.poll(() => record('/positions'), { timeout: 30_000 }).toEqual([]);
  await expect.poll(() => record('/open-orders'), { timeout: 30_000 }).toEqual([]);
  await afterClosing(page, owner, START, true);
  expect(await entries()).toBe(1);
});
