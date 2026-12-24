import { randomBytes } from 'node:crypto';
import { expect } from './journey.mjs';
import { actedAs, api, bestPrices, fromUnits, signUpInBrowser, toUnits, signOutBrowser } from './stack.mjs';
import { signInThere } from './next-front.mjs';

// What a person does on the spot desk in the running app, shared by the cex-spot journeys. Each journey keeps its own
// run file; these helpers take the account they act as.

/**
 * Signs in on the sign-in page. With `to`, it opens there, as for a person who came by that link; without, it opens Home. A browser
 * that has had the new front keeps its door after a sign-out, so this uses whichever door is there.
 */
export async function signIn(page, who, to = null) {
  actedAs(who);
  await page.goto(to ? `/login?redirect=${encodeURIComponent(to)}` : '/login');
  if (await page.evaluate(() => document.documentElement.hasAttribute('data-front-asking'))) return signInThere(page, who);
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** A fresh TEST account, signed up in the browser (details, then the code the stack mails to its outbox file), with a
 * TEST password kept only in the run file (mode 600). */
export async function signUp(page, prefix, options) {
  const handle = `${prefix}${Date.now().toString(36)}`;
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
  await signUpInBrowser(page, who, options);
  await expect(page).not.toHaveURL(/\/register/);
  return who;
}

/**
 * The founder pair's sign-ins, kept in this worker's memory only and shared by every verification it runs. A fresh
 * sign-in per call spent a new 30-second TOTP step per founder, so back-to-back verifications waited for the clock
 * (20 of the 27.6 s one approval took). Never written to disk.
 */
let founderSessions = {};

/**
 * The gates tool's `verify`, in this process: a new context each time (its local-stack guards run on every call) over
 * the kept sign-ins. A refused approval (a kept session that identity no longer honours) drops them and runs once
 * more, signing in again with a fresh TOTP step from the tool's own step file, so a code is never reused. What was still
 * refused after that is returned for the failure message.
 */
async function verifyPending() {
  const gates = await import('../../../../tooling/scripts/local-test-gates.mjs');
  for (let attempt = 1; ; attempt++) {
    const ctx = await gates.makeContext({ log: () => {}, shareSessions: true });
    ctx.sessionCache = founderSessions;
    const run = await gates.verifyAll(ctx);
    if (attempt === 1 && run.approved.some((row) => !row.ok)) {
      founderSessions = {};
      continue;
    }
    return { ...(await gates.status(ctx)), refused: run.approved.filter((row) => !row.ok) };
  }
}

/**
 * How long Review and Submit may wait for their button; each answers in well under a second. A tab made with
 * `browser.newContext()` has no action timeout and is not in the test's failure pictures, so an unbounded press whose
 * button never comes waits out the whole test and keeps nothing. Bounded, the press fails while the tab is open, and the
 * failure names what the page showed.
 */
const PRESS_MS = 60_000;

/** What the verification page showed when a press did not land, read from the page: never fails, never asserts. */
async function verificationShown(page) {
  try {
    const shown = await page.evaluate(() => {
      const form = document.querySelector('form:has([name="kyc-country"])');
      const review = [...(form?.querySelectorAll('button[type=submit]') ?? [])][0];
      const texts = (selector) => [...document.querySelectorAll(selector)].map((el) => el.textContent?.trim().slice(0, 160));
      return {
        path: location.pathname + location.search,
        form: form ? 'shown' : 'absent',
        level: form?.querySelector('select')?.value ?? null,
        country: form?.querySelector('[name="kyc-country"]')?.value ?? null,
        countryValid: form?.querySelector('[name="kyc-country"]')?.checkValidity() ?? null,
        reviewDisabled: review ? review.disabled : null,
        dialogs: texts('[role=dialog], [role=alertdialog], dialog[open]'),
        alerts: texts('[role=alert], .lt-refusal'),
        signInPrompt: document.body.innerText.includes('Sign in to continue'),
        attempts: document.querySelector('[data-testid="verification__attempts"]')?.getAttribute('data-state') ?? null,
      };
    });
    return `verification page: ${JSON.stringify(shown)}`;
  } catch (err) {
    return `verification page unread: ${String(err?.message ?? err).split('\n')[0]}`;
  }
}

/**
 * The account holds an approved Basic level. Verification offers a person cleared for trading (every sign-up) Full and
 * up, so Basic is asked of identity's own door, and the stack's two TEST operators approve it.
 */
async function verifyBasic(who) {
  const client = await api(who);
  const asked = await client.post('/api/identity/trpc/kyc.submit', { tier: 'basic', jurisdiction: 'DE' });
  expect(asked.status, JSON.stringify(asked.body).slice(0, 300)).toBe(200);
  const { refused } = await verifyPending();
  const { body } = await client.get(`/api/identity/trpc/kyc.status?input=${encodeURIComponent(JSON.stringify({ limit: 10 }))}`);
  const held = body.result.data;
  expect(held.tier, JSON.stringify(refused)).toBe('basic');
  expect(held.records.find((r) => r.id === asked.body.result.data.id)?.status, JSON.stringify(refused)).toBe('approved');
}

/** The signed-in person asks for a verification level (Full unless named); the stack's two TEST operators approve it
 * through identity's own door. The cookies are cleared after, so the next sign-in carries the new tier. */
export async function verify(page, who, level = 'Full') {
  if (level === 'Basic') {
    await verifyBasic(who);
    await signOutBrowser(page.context());
    return;
  }
  await page.goto('/verification');
  try {
    // The request form is one tap away, in the level's own rung. Once the tap was taken and no form stood there, in the seconds in which a
    // new account's level for trading is approved and the page reads itself again (#17990).
    const unlock = page
      .locator(`[data-testid="verification__rung"][data-level="${level.toLowerCase()}"]`)
      .getByRole('button', { name: 'Verify to unlock', exact: true });
    const asked = page.getByLabel('Level to request');
    await expect(async () => {
      if (!(await asked.isVisible())) await unlock.click({ timeout: 10_000 });
      await asked.selectOption({ label: level }, { timeout: 5_000 });
    }, 'the request form opens and stays').toPass({ timeout: PRESS_MS });
    await page.getByLabel('Country code').fill('DE');
    await page.getByRole('button', { name: 'Review request' }).click({ timeout: PRESS_MS });
    await page.getByRole('button', { name: 'Submit this request' }).click({ timeout: PRESS_MS });
    await expect(page.getByText('Your reviewed request')).toBeVisible();
  } catch (err) {
    err.message += `\n${await verificationShown(page)}`;
    throw err;
  }
  const { accounts, refused } = await verifyPending();
  expect(accounts.find((a) => a.handle === who.handle)?.tiers, JSON.stringify(refused)).toContain(level.toLowerCase());
  await signOutBrowser(page.context());
}

export const deskPath = (symbol = 'BTC/USDT') => `/trade/spot/${symbol.replace('/', '-')}`;

export async function openDesk(page, who, symbol = 'BTC/USDT') {
  await signIn(page, who);
  // What the market list answered, named in the failure: a desk that never opens shows only "Couldn't load".
  const reads = [];
  const isList = (url) => new URL(url).pathname === '/api/v1/markets';
  // Each read names the page it was made on: a read the sign-in's own page started and goto() cut off is not the desk's.
  const on = () => new URL(page.url()).pathname;
  const answered = (res) => isList(res.url()) && reads.push(`${on()} ${res.status()}`);
  const failed = (req) => isList(req.url()) && reads.push(`${on()} failed (${req.failure()?.errorText ?? 'no answer'})`);
  page.on('response', answered);
  page.on('requestfailed', failed);
  try {
    await page.goto(deskPath(symbol));
    await expect(page.getByRole('button', { name: `Buy ${symbol.split('/')[0]}` })).toBeVisible();
  } catch (err) {
    err.message += `\nmarket list reads: ${reads.join(', ') || 'none'}`;
    throw err;
  } finally {
    page.off('response', answered);
    page.off('requestfailed', failed);
  }
}

/** The review sheet the desk shows before an order is sent ("Review your buy" / "Review your sell"). */
export const reviewSheet = (page) => page.locator('[role=dialog], [role=alertdialog]').filter({ hasText: /Review your (buy|sell)/ });

export const held = (balances, asset) => toUnits(balances[asset]?.used ?? '0');
export const free = (balances, asset) => toUnits(balances[asset]?.free ?? '0');

export async function openOrders(who, symbol = 'BTC/USDT') {
  const { status, body } = await (await api(who)).get(`/api/v1/orders/open?symbol=${encodeURIComponent(symbol)}&limit=100`);
  expect(status).toBe(200);
  return Array.isArray(body) ? body : (body.orders ?? body.items ?? []);
}

/** A whole-USDT price at `percent` of the best bid: a buy there rests, far from anything that would fill it. */
export async function awayBid(percent = 90, symbol = 'BTC/USDT') {
  const { bid } = await bestPrices(symbol);
  const one = toUnits('1');
  return fromUnits(((toUnits(bid) * BigInt(percent)) / 100n / one) * one);
}

/** Run `act` and wait for the desk's own order preview to answer, so Review is pressed on a checked order. */
export async function previewed(page, act) {
  const answer = page.waitForResponse((r) => r.url().includes('/api/v1/orders/preview') && r.request().method() === 'POST');
  await act();
  expect((await answer).status()).toBe(200);
}

/** Fill the limit form on the buy (0) or sell (1) side, press Buy/Sell, return the review dialog. */
export async function reviewLimit(page, side, price, amount, base = 'BTC') {
  await page.locator('[role=tab]', { hasText: /^Limit$/ }).click();
  const at = side === 'buy' ? 0 : 1;
  await page.getByRole('textbox', { name: 'Price' }).nth(at).fill(price);
  await previewed(page, () => page.getByRole('textbox', { name: 'Amount' }).nth(at).fill(amount));
  await page.getByRole('button', { name: side === 'buy' ? `Buy ${base}` : `Sell ${base}` }).click();
  const review = reviewSheet(page);
  await expect(review).toBeVisible();
  return review;
}

/**
 * Confirm a review; a requote asks again, so confirm until the dialog closes (at most three times).
 *
 * Before each press it waits until the dialog has closed or Confirm can be pressed again (a requote), never a fixed
 * time: an order slower than a guess keeps Confirm busy, and a press on a busy Confirm waited for a button that left
 * with the dialog when the order went through (main's run 42675020712, J-portfolio-04 #3: 240 s on a busy Confirm, the
 * order already placed).
 */
export async function confirm(page, side) {
  const sheet = reviewSheet(page);
  const button = page.getByRole('button', { name: side === 'buy' ? 'Confirm buy' : 'Confirm sell' });
  const closedOrReady = async () => (await sheet.count()) === 0 || (await button.isEnabled({ timeout: 1000 }).catch(() => false));
  for (let i = 0; i < 3; i++) {
    await expect.poll(closedOrReady, { timeout: 60_000 }).toBe(true);
    if (!(await sheet.count())) break;
    // The dialog can close between the read above and the press, when the order goes through; only then is a missed press fine.
    await button.click({ timeout: 10_000 }).catch(async (error) => {
      if (await sheet.count()) throw error;
    });
    await page.waitForTimeout(1500);
  }
  await expect(sheet).toHaveCount(0);
}

/** The order sends the browser makes (POST /api/v1/orders), with their bodies, from now on. */
export function placements(page) {
  const sent = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/orders') sent.push(request.postDataJSON());
  });
  return sent;
}

/**
 * Opens Home's "Where you stand": pressing the total opens the sheet where its parts, sources, "Needs you", "Get started"
 * and the Money link sit. The sheet is modal, so close it (closeHow) before pressing anything on Home itself.
 */
export async function openHow(page) {
  const sheet = page.getByTestId('home-where');
  if (await sheet.isVisible()) return;
  await page.getByTestId('home-label').getByRole('button', { name: 'Total balance', exact: true }).click({ timeout: 30_000 });
  await expect(sheet).toBeVisible();
}

/** Opens Home's "Spendable now" from its figure: what it is made of, each part with its source, and Pay yourself. */
export async function openSpendable(page) {
  if (!(await page.getByTestId('home-spendable-sheet').isVisible())) await page.getByTestId('home-spendable').click({ timeout: 30_000 });
  await expect(page.getByTestId('pay-yourself-home')).toBeVisible({ timeout: 30_000 });
}

async function closeSheet(sheet) {
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(sheet).toBeHidden();
}
export const closeHow = (page) => closeSheet(page.getByTestId('home-where'));
export const closeSpendable = (page) => closeSheet(page.getByTestId('home-spendable-sheet'));
