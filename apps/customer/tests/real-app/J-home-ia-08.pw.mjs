// World: restart
import { test, expect } from './journey.mjs';
import { signIn, signUp } from './desk.mjs';
import { expectServiceOff } from './service-off.mjs';
import { ORIGIN, tool } from './stack.mjs';
import { search } from './header-search.mjs';

// J-home-ia-08, in the running app (docs/roadmap/journeys.json): I move between the Exchange and the Web3 shell. Tests titled
// "J-home-ia-08 #<n>" prove a whole step.
const J = 'J-home-ia-08';

test.describe.configure({ mode: 'serial' });

let who;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage({ baseURL: ORIGIN });
  who = await signUp(page, 'hmx');
  await page.context().close();
});

/** A device of its own (nothing remembered), signed in as the person. */
async function device(browser) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await signIn(page, who);
  await page.goto('/home');
  return page;
}

const switcher = (page) => page.getByRole('navigation', { name: 'Switch between the Exchange and Web3' });

/** The Web3 frame: its own bar, its own navigation, none of the Exchange's. */
async function expectWeb3(page) {
  await expect(page.locator('[data-shell="web3"]')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Web3 navigation' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toHaveCount(0);
  await expect(page.getByText('Not INTACHAIN · not audited').first()).toBeVisible();
  await expect(switcher(page).getByRole('link', { name: 'Web3' })).toHaveAttribute('aria-current', 'page');
}

/** The app's frame: the app system's bars, none of the Web3 frame's, and no switch to Web3 in them (the beta blueprint's spine). */
async function expectExchange(page) {
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await expect(page.locator('[data-shell="web3"]')).toHaveCount(0);
  await expect(switcher(page)).toHaveCount(0);
}

/** Opens a Web3 room from the header search: its row, by its name. */
async function openFromSearch(page, name, path) {
  const panel = await search(page, name);
  await panel
    .getByRole('option')
    .filter({ has: page.getByText(name, { exact: true }) })
    .first()
    .click();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
}

test(`${J} #1 /dex, opened from the header search, opens in a different top bar, bottom bar and navigation`, async ({ browser }) => {
  const page = await device(browser);
  await expectExchange(page);
  await openFromSearch(page, 'DEX', '/dex');
  await expectWeb3(page);
  await page.getByRole('navigation', { name: 'Web3 navigation' }).getByRole('link', { name: 'Pools' }).click();
  await expect(page).toHaveURL(/\/dex\/pools$/);

  // On a phone the bottom bar differs too: Web3 has its own sections, never the app's tabs, and back again.
  await page.setViewportSize({ width: 390, height: 844 });
  const web3Bar = page.getByRole('navigation', { name: 'Web3 sections on phone' });
  const appBar = page.getByRole('navigation', { name: 'Main', exact: true });
  await expect(web3Bar).toBeVisible();
  await expect.poll(async () => await web3Bar.getByRole('link').allInnerTexts()).toEqual(['Swap', 'Pools', 'Wallet', 'Explorer', 'All']);
  await expect(web3Bar.getByRole('link', { name: 'Pools' })).toHaveAttribute('aria-current', 'page');
  await expect(appBar).toHaveCount(0);
  await page.goto('/money');
  await expect(appBar).toBeVisible();
  await expect(web3Bar).toHaveCount(0);
  await page.context().close();
});

test(`${J} #2 a room with no indexer or no wallet keeps its layout and names the blocker; a malformed id says not found`, async ({
  browser,
}) => {
  const page = await device(browser);
  // Every indexer room is built now (the pool page since #6880), and so is the new-pool room (J-dex-protocol-12). Opened
  // with no wallet connected, it keeps its full layout (the form), names the blocker, and offers the way back.
  await page.goto('/dex/pools/new');
  await expectWeb3(page);
  await expect(page.getByRole('form', { name: 'New pool' })).toBeVisible();
  await expect(page.getByText('Blocked by')).toBeVisible();
  await expect(page.getByText('This page has no wallet to sign with yet.', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to DEX' })).toBeVisible();

  // With no indexer: the indexer service is stopped, and the pool list (an indexer room) keeps its full layout (the table
  // with every column, New pool and Positions) and names the indexer as the blocker. It is started again after.
  try {
    tool('local-test-stack.mjs', 'stop', 'indexer');
    await page.goto('/dex/pools');
    await expectWeb3(page);
    const table = page.locator('[role="region"][aria-label="Pools"] table');
    await expect(table).toBeVisible();
    await expect(table.getByRole('columnheader')).toHaveText([
      'Pool',
      'Token contracts',
      'Fee tier',
      'Reserves',
      'Volume (24 h)',
      'Created at block',
      'Add liquidity',
    ]);
    await expect(page.getByRole('link', { name: 'New pool', exact: true })).toHaveAttribute('href', '/dex/pools/new');
    await expect(page.getByRole('link', { name: 'Your positions', exact: true })).toHaveAttribute('href', '/dex/positions');
    await expect(table).toContainText(/The pool list was not read: the indexer service (didn’t answer|is not running here)/, {
      timeout: 30_000,
    });
  } finally {
    tool('local-test-stack.mjs', 'start', '--only', 'indexer');
  }

  // A malformed pool id is not found, with no lookup and no blocker: the page says so in words.
  await page.goto('/dex/pools/TEST-pool');
  await expectWeb3(page);
  await expect(page.locator('[data-code="protocol.not_found"]')).toBeVisible();
  await expect(page.getByText('Not found on this network').first()).toBeVisible();
  await expect(page.getByText('Blocked by')).toHaveCount(0);

  await page.goto('/chain/tx/not-a-hash');
  await expectWeb3(page);
  await expect(page.getByText('Not found on this network')).toBeVisible();
  await expect(page.getByText('The indexer reader for this page is not built in this build.')).toHaveCount(0);
  await page.context().close();
});

test(`${J} #3 a blocked action names its blocker: an outside one is the shared service-off notice with its code, our own gap never has a code`, async ({
  browser,
}) => {
  const page = await device(browser);
  // Staking waits on the INTACHAIN launch go-ahead, an outside gate on the allowlist (chain.go).
  await page.goto('/chain/validators');
  await expectWeb3(page);
  for (const [action, label] of [
    ['stake', 'Stake'],
    ['unstake', 'Unstake'],
  ]) {
    const row = page.locator(`[data-action="${action}"]`);
    await expect(row.getByRole('button', { name: label })).toBeDisabled();
    await expectServiceOff(row.locator('[data-not-connected]'), 'chain.go', label);
  }
  // Swapping is blocked by a gap of our own on this stack: the kit's shared empty-state component (`.lt-empty`, the Volt template's empty state) names it, with no code at all.
  await page.goto('/dex');
  await expectWeb3(page);
  const swap = page.locator('[data-action="swap"]');
  const button = swap.getByRole('button', { name: 'Swap' });
  await expect(button).toBeDisabled();
  const note = swap.getByRole('note');
  await expect(note).toHaveCount(1);
  const gap = note.locator(':scope > .lt-empty');
  await expect(gap).toHaveCount(1);
  await expect(gap.getByRole('heading')).toHaveText(/^Blocked: .+/);
  // The blocker it names is the one the disabled Swap names, once the room has read its sources: while a source is still
  // being read the blocker moves on from one "still checking" to the next, so both are read together, from one render,
  // and only a settled blocker counts.
  const reading = async () => {
    const { title, said } = await swap.evaluate((row) => ({
      title: row.querySelector('button')?.getAttribute('title') ?? '',
      said: row.querySelector('[role="note"] > .lt-empty :is(h1, h2, h3, h4, h5, h6, [role="heading"])')?.textContent ?? '',
    }));
    const tidy = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
    return { said: tidy(said), named: tidy(`Blocked: ${title}`) };
  };
  await expect.poll(async () => (await reading()).said, { timeout: 30_000 }).not.toMatch(/still checking/);
  const settled = await reading();
  expect(settled.said).toBe(settled.named);
  // No code: no service-off notice, no allowlist code and no dotted refusal code in its words.
  await expect(page.locator('[data-not-connected]')).toHaveCount(0);
  await expect(note.locator('[data-code], .service-off')).toHaveCount(0);
  const words = (await note.innerText()).replace(/\s+/g, ' ');
  for (const code of ['rail.crypto', 'chain.go', 'audit.external', 'owner.decision']) expect(words).not.toContain(code);
  expect(words).not.toMatch(/\b[a-z][a-z_]*\.[a-z][a-z_.]*\b/);
  await page.context().close();
});

test(`${J} #4 switching back returns the last Exchange room; a device with no history gets the defaults`, async ({
  browser,
  stepPicture,
}) => {
  const page = await device(browser);
  await page.goto('/money');
  await expectExchange(page);
  await openFromSearch(page, 'DEX', '/dex');
  await switcher(page).getByRole('link', { name: 'Exchange' }).click();
  await expect(page).toHaveURL(/\/money$/);
  await expectExchange(page);
  await page.context().close();

  // Signed in on a device that remembers no room (the two kept addresses are cleared, as on a first visit): Exchange
  // opens the start page, which for a signed-in person is Home, not the room another device left.
  const first = await device(browser);
  await first.goto('/chain');
  await expectWeb3(first);
  await first.evaluate(() => ['if.shell.exchange', 'if.shell.web3'].forEach((key) => localStorage.removeItem(key)));
  await first.reload();
  await expectWeb3(first);
  await expect(switcher(first).getByRole('link', { name: 'Exchange', exact: true })).toHaveAttribute('href', '/');
  await switcher(first).getByRole('link', { name: 'Exchange', exact: true }).click();
  await expect(first).toHaveURL(/\/home$/);
  await expectExchange(first);
  await first.context().close();

  // Signed out, with nothing opened before: Exchange opens the start page too, which is the public desk.
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const fresh = await context.newPage();
  await fresh.goto('/chain');
  await expectWeb3(fresh);
  await expect(switcher(fresh).getByRole('link', { name: 'Exchange' })).toHaveAttribute('href', '/');
  await switcher(fresh).getByRole('link', { name: 'Exchange' }).click();
  await expect(fresh).toHaveURL(/\/trade\/futures$/);
  await stepPicture(fresh);
  await context.close();

  const phone = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 390, height: 844 } });
  const visitor = await phone.newPage();
  await visitor.goto('/dex');
  // A phone draws the Web3 rooms as its bottom tabs, so the laptop's row of them is not looked for here.
  await expect(visitor.locator('[data-shell="web3"]')).toBeVisible();
  await expect(switcher(visitor).getByRole('link', { name: 'Web3' })).toHaveAttribute('aria-current', 'page');
  expect(
    await visitor.evaluate(() => document.documentElement.scrollWidth),
    'a signed-out phone visitor on /dex scrolls no wider than 390',
  ).toBeLessThanOrEqual(390);
  await phone.close();
});

test(`${J} #5 /dex signed out is the public read-only view with a prompt to sign in`, async ({ browser }) => {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  // Every call the page makes, so "nothing here moves money" is read from the wire: no write (non-GET) call goes out.
  const calls = [];
  page.on('request', (req) => calls.push({ method: req.method(), url: req.url() }));
  await page.goto('/dex');
  await expectWeb3(page);
  await expect(page.getByText('Read only · nothing here moves money').first()).toBeVisible();
  await expect(page.getByRole('heading', { name: 'DEX', exact: true })).toBeVisible();
  await expect(page.getByText('No wallet connected')).toBeVisible();
  // Read only: the one action that moves money here, Swap (the form's own and the room's action row), is drawn disabled.
  // Each is pressed anyway (`force`): the page stays on /dex and no write request goes out.
  const swaps = page.getByRole('button', { name: 'Swap', exact: true });
  await expect(swaps).toHaveCount(2);
  for (const swap of await swaps.all()) {
    await expect(swap).toBeDisabled();
    const from = calls.length;
    await swap.click({ force: true });
    await page.waitForTimeout(1_000);
    await expect(page).toHaveURL(/\/dex$/);
    // A write is any non-GET call but the app's own session check (identity's auth.refresh, which a signed-out page sends
    // on load and which stores nothing for a person with no session).
    const writes = calls
      .slice(from)
      .filter((c) => !['GET', 'HEAD', 'OPTIONS'].includes(c.method) && !c.url.includes('/api/identity/trpc/auth.refresh'));
    expect(writes, JSON.stringify(writes)).toEqual([]);
  }
  const logIn = page.getByRole('banner').getByRole('link', { name: 'Log in' });
  await expect(logIn).toBeVisible();
  await expect(page.getByRole('banner').getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/register');
  await logIn.click();
  await expect(page.getByRole('dialog', { name: 'Sign in or create your account', exact: true })).toBeVisible();
  await context.close();
});
