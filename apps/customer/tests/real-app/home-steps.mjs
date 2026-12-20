import { privateKeyToAccount } from 'viem/accounts';
import { createHash } from 'node:crypto';
import { expect } from './journey.mjs';
import { walletSection } from './wallet-page.mjs';
import { ORIGIN } from './stack.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID } from './dex.mjs';
import { installTestWallet, TEST_WALLET } from './test-wallet.mjs';
import { connectAndSign, connections } from './venue-room.mjs';

// Home's parts as J-home-ia-01's files read them (J-home-ia-01.pw.mjs on the launch model, J-home-ia-01-custodial.pw.mjs
// where our own ledger holds the money): the total's grouping, Needs you, the Get started tile and a connected wallet.

/** "1234567.891" -> "1,234,567.891": the grouping the hero number speaks. */
export function grouped(decimal) {
  const [whole, frac] = decimal.split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${frac === undefined ? '' : `.${frac}`}`;
}

/** A UUID (version 4 layout) derived from a business key, for APIs that take a UUID id. */
export function businessUuid(key) {
  const hex = createHash('sha256').update(key).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${((parseInt(hex[16], 16) & 3) | 8).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Do `act`, then wait until the change is written to the account's view record (the app waits half a second, then writes). */
export async function savedToAccount(page, act) {
  const written = page.waitForResponse((res) => res.url().includes('preferences.set') && res.request().method() === 'POST');
  await act();
  expect((await written).status()).toBe(200);
}

/** Home's Needs you list, and a check that every owner answered, so the list is the whole answer. */
export function needsYou(page) {
  const work = page.locator('section[aria-labelledby="home-work-title"]');
  const rows = work.getByTestId('home-work__row');
  const settled = async () => {
    await expect(work.locator('[data-slot="state-block"]')).toHaveCount(0);
    await expect(work.locator('[data-missing]')).toHaveCount(0);
  };
  return { work, rows, settled };
}

/** Each Get started step as the tile shows it: { step: status }, plus where each open step leads. */
export async function startedSteps(page) {
  const rows = page.locator('section[aria-labelledby="home-started-title"] [data-step]');
  await expect(rows).toHaveCount(5);
  // A step still being read never counts: wait until every one has its answer.
  await expect(rows.and(page.locator('[data-status="checking"]'))).toHaveCount(0, { timeout: 20_000 });
  const steps = {};
  for (const row of await rows.all()) {
    steps[await row.getAttribute('data-step')] = { status: await row.getAttribute('data-status'), href: await row.getAttribute('href') };
  }
  return steps;
}

/** { step: status } from `startedSteps`. */
export const statuses = (steps) => Object.fromEntries(Object.entries(steps).map(([id, step]) => [id, step.status]));

/**
 * The person connects a TEST wallet to their account from a second device: the Venue account room's own Connect and the
 * wallet's signature, which svc-protocol records as theirs. The venue account that wallet owns is their trading account
 * at the venue. Returns the wallet's address, lowercase, as the venue names the account's owner.
 */
export async function connectsWallet(browser, who, walletKey) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await installTestWallet(page, { chainId: CHAIN_ID, privateKey: walletKey });
    await signIn(page, who);
    await page.goto('/wallet');
    await walletSection(page, 'Venue account');
    await expect(page).toHaveURL(/\/wallet\/venue$/);
    await page.getByRole('button', { name: `Connect ${TEST_WALLET.name}`, exact: true }).click();
    await connectAndSign(page);
  } finally {
    await context.close();
  }
  const address = privateKeyToAccount(walletKey).address;
  expect((await connections(who)).map((c) => [c.address, c.status])).toEqual([[address, 'live']]);
  return address.toLowerCase();
}

/**
 * Opens More on Home. On a desktop, an account that holds money keeps its markets and Recent activity there, beside Holdings and
 * Positions; a new account's Home has no tabs and shows both at once.
 */
export async function openMore(page) {
  const more = page.getByRole('navigation', { name: 'Portfolio', exact: true }).getByRole('button', { name: 'More', exact: true });
  await more.click({ timeout: 30_000 });
  await expect(more).toHaveAttribute('aria-pressed', 'true');
}

/** Home is drawn: its Recent activity section is on the page, so a missing tile is not a page still loading. */
export async function homeDrawn(page) {
  await expect(
    page.locator('section[aria-labelledby="home-activity-title"]').getByRole('heading', { name: 'Recent activity', exact: true }),
  ).toBeVisible();
}
