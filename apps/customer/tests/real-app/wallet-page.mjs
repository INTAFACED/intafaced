import { expect } from './journey.mjs';
import { TEST_WALLET } from './test-wallet.mjs';

// The Wallet page (/wallet) as the journeys use it: the card opens the sheet with the wallet's other rooms and its
// holdings; "Connect the one I use" opens the sheet with the browser wallet.

const CONNECT = 'Connect the one I use';
const roomsNav = (page) => page.getByRole('navigation', { name: 'Wallet sections', exact: true });

/** The sheet with the browser wallets and, once one is connected, its name, address and network. */
export async function openBrowserWallet(page) {
  await page.getByRole('button', { name: CONNECT, exact: true }).click();
  const sheet = page.getByRole('dialog', { name: CONNECT });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The sheet behind the wallet card: the other wallet rooms, then the wallet's holdings and positions. */
export async function openWalletCard(page) {
  await page.getByRole('button', { name: /^Your wallet(?:,|$)/ }).click();
  await expect(roomsNav(page)).toBeVisible();
}

/** Chooses a token by its name in the Send form, whose list shows how much of each the wallet holds beside the name. */
export async function chooseSendToken(form, name) {
  const option = form.locator('option').filter({ hasText: new RegExp(`^${name}(?: · .+)?$`) });
  await form.getByRole('combobox', { name: 'Token', exact: true }).selectOption(await option.getAttribute('value'));
}

/** Connects the TEST wallet in this page on /wallet, until the page shows that wallet's own address. */
export async function connectBrowserWallet(page) {
  await page.goto('/wallet');
  const sheet = await openBrowserWallet(page);
  await sheet.getByRole('button', { name: `Connect ${TEST_WALLET.name}`, exact: true }).click();
  await expect(page.locator('[data-route="wallet"][data-wallet-source="browser"]')).toBeVisible();
  await expect(sheet).toHaveCount(0);
}

/**
 * Opens one room of the wallet by its name: from /wallet through the card, or through "Connect the one I use" while the
 * page has no wallet; inside another wallet room by its tab.
 */
export async function walletSection(page, name, options = {}) {
  if (new URL(page.url()).pathname !== '/wallet') {
    await page.getByRole('button', { name, exact: true }).click(options);
    return;
  }
  if (!(await roomsNav(page).isVisible())) {
    const room = page.locator('[data-route="wallet"][data-wallet-source]');
    await expect(room).toBeVisible({ timeout: 30_000 });
    if ((await room.getAttribute('data-wallet-source')) === 'none') await openBrowserWallet(page);
    else await openWalletCard(page);
  }
  await roomsNav(page).getByRole('link', { name, exact: true }).click(options);
}
