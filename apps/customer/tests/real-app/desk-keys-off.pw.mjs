// World: book, restart
import { test, expect } from './journey.mjs';
import { signUp, verify } from './desk.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { openVenueDesk, venueForThisFile } from './venue.mjs';

// intafaced#13361 (WCAG 2.1.4): the trading desk's single keys (B and S open an order review, F starts the flatten hold,
// the comma opens Settings) can be turned off. The switch is in Keyboard shortcuts (and Settings → Display), is kept
// with the account (the `ui.view` record's `deskKeys`), and Keyboard shortcuts says the keys are off. Off, B, S and F
// open nothing and send nothing; a reload keeps them off. Nothing here places an order.
const DESK = '/trade/futures?symbol=BTC-PERP';

test.describe.configure({ mode: 'default' });
venueForThisFile(test);

const REVIEW_QUOTE = '/api/trade/trpc/venueReview.quote';

/** Every POST the page makes to the venue door (a review's quote or preview, a prepare, a submit). */
function venueAsks(page) {
  const sent = [];
  page.on('request', (r) => {
    const { pathname } = new URL(r.url());
    if (r.method() === 'POST' && (pathname.startsWith('/api/v1/venue/') || pathname === REVIEW_QUOTE)) sent.push(pathname);
  });
  return sent;
}

const settingsDialog = (page) => page.getByTestId('perps-settings');
const review = (page) => page.getByTestId('venue-review');
const blur = (page) => page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());

async function openShortcuts(page) {
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-shortcuts').click();
  const toggle = page.getByTestId('perps-shortcuts-desk-keys');
  await expect(toggle).toBeVisible();
  return toggle;
}

/** B, S and F (F held for a second, past the flatten hold's 0.65 s) and the comma, pressed with focus on the desk. */
async function pressDeskKeys(page) {
  await blur(page);
  await page.keyboard.press('b');
  await page.keyboard.press('s');
  await page.keyboard.press('Shift+B');
  await page.keyboard.press('Shift+S');
  await page.keyboard.down('f');
  await page.clock.runFor(1_000);
  await page.keyboard.up('f');
  await page.keyboard.press(',');
}

test('the desk’s single keys turned off in Keyboard shortcuts: B, S and F open and send nothing, and a reload keeps them off', async ({
  page,
}) => {
  test.setTimeout(240_000);
  // The page's clock runs as usual; it only lets F be held past the flatten hold's 0.65 s without a fixed wait.
  await page.clock.install();
  const who = await signUp(page, 'dkey');
  await verify(page, who);
  await openVenueDesk(page, who, DESK, testWalletKey());
  const asks = venueAsks(page);

  // On (the default), the same keys act: B asks the venue for the review of a buy, the comma opens Settings.
  await blur(page);
  await page.keyboard.press('b');
  const ticket = page.getByTestId('venue-ticket');
  await ticket.getByRole('textbox', { name: 'Size (BTC)', exact: true }).fill('0.001');
  await blur(page);
  const previewed = page.waitForRequest((r) => r.method() === 'POST' && new URL(r.url()).pathname === REVIEW_QUOTE, {
    timeout: 30_000,
  });
  await page.keyboard.press('b');
  await previewed;
  await page.keyboard.press('Escape');
  await expect(review(page)).toHaveCount(0);
  await blur(page);
  await page.keyboard.press(',');
  await expect(settingsDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);

  // Off, in Keyboard shortcuts: written to the account, and the dialog says so.
  const toggle = await openShortcuts(page);
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  const saved = page.waitForRequest(
    (r) => r.url().includes('preferences.set') && r.method() === 'POST' && (r.postData() ?? '').includes('"deskKeys":false'),
    { timeout: 15_000 },
  );
  await toggle.click();
  await saved;
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('perps-shortcuts-keys-off')).toHaveText(
    'Desk keys are off: only Ctrl or ⌘ with / works, to open this list. Esc still closes a menu or dialog, and the chart’s own keys work while it has focus.',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('perps-shortcuts')).toHaveCount(0);

  const before = asks.length;
  await pressDeskKeys(page);
  await expect(review(page)).toHaveCount(0);
  await expect(settingsDialog(page)).toHaveCount(0);
  await expect(page.locator('[data-testid="venue-flatten"] [data-holding]')).toHaveCount(0);
  expect(asks.slice(before)).toEqual([]);

  // A reload reads the account's record: still off, and the keys still do nothing.
  await page.reload();
  await expect(page.getByTestId('perps-settings-key')).toBeVisible({ timeout: 30_000 });
  await expect(await openShortcuts(page)).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await page.getByTestId('perps-settings-key').click();
  await page.getByTestId('perps-menu-settings').click();
  await expect(page.getByTestId('perps-settings-desk-keys')).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(settingsDialog(page)).toHaveCount(0);

  const afterReload = asks.length;
  await pressDeskKeys(page);
  await expect(review(page)).toHaveCount(0);
  await expect(settingsDialog(page)).toHaveCount(0);
  expect(asks.slice(afterReload)).toEqual([]);
});
