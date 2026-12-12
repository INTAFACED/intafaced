// World: none
import { test, expect } from './journey.mjs';
import { closeHow, openHow, signIn, signUp } from './desk.mjs';
import { ORIGIN } from './stack.mjs';
import { answerAfterNavigation } from './navigation.mjs';

// J-home-ia-03, in the running app (docs/roadmap/journeys.json): I make Home mine. Tests titled "J-home-ia-03 #<n>" prove
// a whole step. One TEST person on two devices (two browser contexts with nothing shared but the account).
const J = 'J-home-ia-03';

test.describe.configure({ mode: 'serial' });

let who;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await browser.newPage();
  who = await signUp(page, 'hmt');
  await page.close();
});

/** A device: its own browser context, signed in as the person, on Home. */
async function device(browser) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await signIn(page, who);
  await page.goto('/home');
  await expect(page.getByTestId('if-home')).toBeVisible();
  // While the balance call is out Home draws its balance as busy; tiles are read only after that answer.
  await expect(page.getByTestId('home-hero')).toBeVisible();
  await expect(page.getByTestId('home-hero').locator('[aria-busy="true"]')).toHaveCount(0);
  return { context, page };
}

/** Home's panels that Customise Home orders, in the order they are drawn. Get started is the head of the work panel. */
const PANELS = [
  ['work', '[data-testid="home-next"]'],
  ['markets', '[data-testid="hp-markets"]'],
  ['activity', 'section[aria-labelledby="home-activity-title"]'],
];
async function drawnTiles(page) {
  return page
    .getByTestId('if-home')
    .locator(PANELS.map(([, selector]) => selector).join(', '))
    .evaluateAll((nodes, panels) => nodes.map((node) => panels.find(([, selector]) => node.matches(selector))[0]), PANELS);
}

/** Customise Home sits in Home's "Where you stand", which stays open behind it. */
async function openCustomise(page) {
  await openHow(page);
  await page.getByRole('button', { name: 'Customise Home' }).click();
  const dialog = page.getByRole('dialog', { name: 'Customise Home' });
  await expect(dialog).toBeVisible();
  return dialog;
}
async function done(page, dialog) {
  await dialog.getByRole('button', { name: 'Done' }).click();
  await closeHow(page);
}
const outcome = (dialog) => dialog.getByRole('status');

/** The `home.tiles` record identity answers to the app's own read, found in the tRPC reply whatever its wrapping. */
function homeTilesIn(body) {
  if (body && typeof body === 'object') {
    if (body.namespace === 'home.tiles' && 'version' in body) return body;
    for (const value of Object.values(body)) {
      const found = homeTilesIn(value);
      if (found) return found;
    }
  }
  return null;
}
const isRead = (res) => res.url().includes('preferences.get') && decodeURIComponent(res.url()).includes('home.tiles');
const isWrite = (res) => res.url().includes('preferences.set') && res.request().method() === 'POST';

/** The order the dialog lists, and which tiles it marks hidden. */
async function listed(dialog) {
  return dialog
    .locator('[data-tile]')
    .evaluateAll((rows) =>
      rows.map((row) => `${row.getAttribute('data-tile')}${row.getAttribute('data-hidden') === 'true' ? ' (hidden)' : ''}`),
    );
}

test(`${J} #1 Customise Home hides and reorders tiles on the account: the same layout on another device, Reset, and a conflict keeps the newer layout`, async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const a = await device(browser);
  // Home has one layout, so one shipped order: the next step, the markets, the activity.
  const shipped = ['work', 'markets', 'activity'];
  await expect.poll(() => drawnTiles(a.page)).toEqual(shipped);

  // Hide the markets tile and move Recent activity up two places: past Markets and past the work list, which is drawn,
  // so the move shows on Home itself.
  let dialog = await openCustomise(a.page);
  const shippedList = await listed(dialog);
  expect(shippedList.some((tile) => tile.endsWith('(hidden)'))).toBe(false);
  await dialog.getByRole('checkbox', { name: 'Show Markets' }).uncheck();
  await expect(outcome(dialog)).toHaveText('Saved to your account.');
  for (const step of [1, 2]) {
    await dialog.getByRole('button', { name: 'Move Recent activity up' }).click();
    await expect(outcome(dialog), `move ${step}`).toHaveText('Saved to your account.');
  }
  // The new order is the shipped one with Recent activity first, and Markets is marked hidden. Get started is the head of
  // the work panel, so Recent activity passes the two together.
  const shippedOrder = shippedList.map((tile) => tile.replace(/ \(hidden\)$/, ''));
  expect(shippedOrder).toEqual(['started', 'work', 'markets', 'activity']);
  const order = ['activity', 'started', 'work', 'markets'];
  const chosen = await listed(dialog);
  expect(chosen).toEqual(order.map((tile) => (tile === 'markets' ? 'markets (hidden)' : tile)));
  await done(a.page, dialog);

  // After a reload the account answers that layout to the app's own read: this order, Markets hidden.
  const reread = await answerAfterNavigation(a.page, isRead, () => a.page.reload());
  const stored = homeTilesIn(await (await reread).json());
  expect(stored?.value).toEqual({ order, hidden: ['markets'] });
  // The tile is gone, and Customise lists it as hidden; the other tiles are drawn in the new order.
  await expect(a.page.getByTestId('if-home')).toBeVisible();
  await expect(a.page.getByTestId('hp-markets')).toHaveCount(0);
  // Home draws its tiles in the stored order: Recent activity now sits above the tile it passed, and Markets is gone.
  const mine = ['activity', 'work'];
  await expect.poll(() => drawnTiles(a.page)).toEqual(mine);
  dialog = await openCustomise(a.page);
  expect(await listed(dialog)).toEqual(chosen);
  await done(a.page, dialog);
  // Hiding the tile hid nothing else: the markets are still a door in the top bar.
  await expect(a.page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Trade' })).toBeVisible();

  // Another device, with nothing stored in its browser, shows the same Home.
  const b = await device(browser);
  await expect(b.page.getByTestId('hp-markets')).toHaveCount(0);
  await expect.poll(() => drawnTiles(b.page)).toEqual(mine);

  // Both devices have the layout open at the same version. A changes it first; B's change then meets a version
  // conflict, and B shows the newer layout instead of writing over it.
  const onA = await openCustomise(a.page);
  const onB = await openCustomise(b.page);
  await onA.getByRole('checkbox', { name: 'Show Recent activity' }).uncheck();
  await expect(outcome(onA)).toHaveText('Saved to your account.');
  // B's write is refused by identity as a version conflict, and the dialog says it is a conflict; the box goes back.
  const refused = b.page.waitForResponse(isWrite);
  await onB.getByRole('checkbox', { name: 'Show Markets' }).click();
  const answer = await refused;
  expect(answer.status()).toBe(409);
  expect(JSON.stringify(await answer.json())).toContain('preferences.version_conflict');
  await expect(outcome(onB)).toHaveAttribute('data-outcome', 'conflict');
  await expect(onB.locator('[data-tile="activity"]')).toHaveAttribute('data-hidden', 'true');
  await expect(onB.locator('[data-tile="markets"]')).toHaveAttribute('data-hidden', 'true');
  await done(b.page, onB);
  await b.page.reload();
  await expect.poll(() => drawnTiles(b.page)).toEqual(['work']);

  // Reset returns the shipped order with every tile shown, on both devices.
  const reset = await openCustomise(b.page);
  await reset.getByRole('button', { name: 'Reset' }).click();
  await expect(outcome(reset)).toHaveText('Saved to your account.');
  expect(await listed(reset)).toEqual(shippedList);
  await done(b.page, reset);
  await expect.poll(() => drawnTiles(b.page)).toEqual(shipped);
  await done(a.page, onA);
  await a.page.reload();
  await expect(a.page.getByTestId('if-home')).toBeVisible();
  await expect.poll(() => drawnTiles(a.page)).toEqual(shipped);

  await a.context.close();
  await b.context.close();
});
