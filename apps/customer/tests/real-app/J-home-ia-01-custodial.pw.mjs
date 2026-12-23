// World: book, restart
import { createHash } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, bestPrices, fromUnits, fund, ORIGIN, restartService, toUnits } from './stack.mjs';
import { fundedTrader, openOrders, openHow, signIn, signUp, verify } from './desk.mjs';
import { PASSKEY_ORIGIN, addPasskey, virtualAuthenticator } from './identity-factors.mjs';
import { CHAIN_ID } from './dex.mjs';
import { testWalletKey } from './test-wallet.mjs';
import { sameDecimal, testDeposit, venueBalance, venueRecord } from './venue.mjs';
import {
  grouped,
  businessUuid,
  savedToAccount,
  needsYou,
  startedSteps,
  statuses,
  connectsWallet,
  homeDrawn,
  openMore,
} from './home-steps.mjs';

// J-home-ia-01's custodial part (CUSTODIAL_PART in tooling/scripts/launch-custody.mjs): Home where our own ledger holds
// the person's money, which launch does not run (it runs custody off). It keeps today's switch, custody on. Two steps
// are proven here too: #7 and #8, since a loan exists only on our own ledger (custody off the bank lends nothing), and #6's
// ledger branch, a deposit into our own ledger that leaves Add money open, which custody off cannot be made. Every step
// is also proven on the launch model: #1, #2 and #3 in J-home-ia-01-venue.pw.mjs, #4, #5, #6 and #9 in J-home-ia-01.pw.mjs. One TEST person holds TEST USDT and BTC through the real ledger, plus a fiat code no
// market prices. The three tests titled "with the user-venue door off" read Home's total where the door is off, the
// bank's own valuation. "Checked on our own ledger" tests read #5's history on our ledger.
const J = 'J-home-ia-01';

test.describe.configure({ mode: 'serial' });

let who;

/** A decimal string rounded half up to `places`, without a float. */
function roundTo(decimal, places) {
  const [whole, frac = ''] = decimal.split('.');
  const padded = `${frac}${'0'.repeat(places + 1)}`;
  let units = BigInt(`${whole}${padded.slice(0, places)}`);
  if (Number(padded[places]) >= 5) units += 1n;
  const text = units.toString().padStart(places + 1, '0');
  return `${text.slice(0, -places)}.${text.slice(-places)}`;
}

/** The bank's own valuation for this person, as Home and Assets must show it. */
async function bankSummary(input) {
  const client = await api(who);
  const query = input ? `?input=${encodeURIComponent(JSON.stringify(input))}` : '';
  const { status, body } = await client.get(`/api/bank/trpc/portfolio.summary${query}`);
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

/** What the total on the page says it is (the hero number's spoken label). */
const totalOn = (page, scopes) =>
  page
    .locator(
      scopes
        .split(',')
        .map((scope) => `${scope.trim()} [data-slot="hero-number"]`)
        .join(', '),
    )
    .first();
async function spokenTotal(page, scope) {
  return totalOn(page, scope).locator('[role=img]').first().getAttribute('aria-label');
}

const HOME_TOTAL = '[data-testid="home-total"]';

const usd = (summary) => (summary.totalUsd === null ? null : `$${grouped(summary.totalUsd)}`);

/**
 * The TEST market maker keeps moving BTC's price, so the page is compared with the bank's reads just before and just after
 * it loads: the page must show one of those two valuations exactly.
 */
async function showsBankTotal(page, path, scope, expected, input) {
  await expect
    .poll(
      async () => {
        const before = expected(await bankSummary(input));
        await page.goto(path);
        await totalOn(page, scope).locator('[role=img]').first().waitFor();
        const shown = await spokenTotal(page, scope);
        const after = expected(await bankSummary(input));
        return shown === before || shown === after ? 'same' : `page ${shown}, bank ${before} then ${after}`;
      },
      { timeout: 60_000, intervals: [1_000] },
    )
    .toBe('same');
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const page = await browser.newPage();
  who = await fundedTrader(page, 'hm', '1000');
  expect(fund(who.email, 'BTC', '0.01').tx).toBeTruthy();
  expect(fund(who.email, 'EUR', '25').tx).toBeTruthy();
  // The newest movement, with all 18 decimals, so the list must show it to the last digit.
  expect(fund(who.email, 'USDT', '0.123456789012345678').tx).toBeTruthy();
  await page.close();
});

test(`${J}, with the user-venue door off: Home shows the bank's total to the cent, names what it leaves out, and follows the unit chosen (BTC, or dollars with a note)`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page, who);
  await showsBankTotal(page, '/', HOME_TOTAL, usd);
  const summary = await bankSummary();

  // EUR has no USD market: it is named as left out, never counted as zero.
  expect(summary.unpriced.map((row) => row.asset)).toContain('EUR');
  await openHow(page);
  await expect(page.getByText(/Excludes \d+ coins? \(no USD price\)/)).toBeVisible();

  // The person picks BTC in View; Home then shows the bank's BTC total, or keeps dollars and says why.
  await page.goto('/view');
  await savedToAccount(page, () => page.getByLabel(/Display currency/).selectOption('BTC'));
  try {
    const inBtc = await bankSummary({ displayCurrency: 'BTC' });
    if (inBtc.btc?.total) {
      await showsBankTotal(page, '/', HOME_TOTAL, (row) => (row.btc?.total ? `₿${grouped(roundTo(row.btc.total, 8))}` : null), {
        displayCurrency: 'BTC',
      });
      await expect(page.getByText(/^Shown in BTC at the current BTC price\. In dollars: \$[\d,.]+$/)).toBeVisible();
    } else {
      await showsBankTotal(page, '/', HOME_TOTAL, usd, { displayCurrency: 'BTC' });
      await expect(page.getByText(/There is no BTC price right now, so the total is shown in dollars\./)).toBeVisible();
    }
    await expect(page.locator('[data-slot="state-block"][data-kind="error"]')).toHaveCount(0);
  } finally {
    // Back to dollars for the steps that follow, even when this one fails.
    await page.goto('/view');
    await savedToAccount(page, () => page.getByLabel(/Display currency/).selectOption('USD'));
  }
});

test(`${J}, with the user-venue door off: the eye hides amounts and keeps prices, and the choice follows the person to another device`, async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signIn(page, who);
  await page.goto('/');
  await expect(totalOn(page, HOME_TOTAL).locator('[role=img]')).toBeVisible();
  await savedToAccount(page, () =>
    page
      .getByRole('button', { name: /Hide balances/ })
      .first()
      .click(),
  );
  await expect(totalOn(page, HOME_TOTAL)).toHaveAttribute('data-hidden', 'true');
  await expect(totalOn(page, HOME_TOTAL).getByLabel(/Hidden/)).toBeVisible();
  // Prices are not balances: the markets on Home still show theirs.
  await openMore(page);
  await expect(page.getByTestId('hp-markets').getByRole('listitem').first().getByTestId('home-market-price')).toContainText(/\d/);
  await expect(page.getByRole('button', { name: /Show balances/ }).first()).toBeVisible();

  // A second device: a fresh browser with nothing stored, signed in as the same person.
  const other = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const second = await other.newPage();
  await signIn(second, who);
  await second.goto('/');
  await expect(totalOn(second, HOME_TOTAL)).toHaveAttribute('data-hidden', 'true');
  await expect(second.getByRole('button', { name: /Show balances/ }).first()).toBeVisible();
  await savedToAccount(second, () =>
    second
      .getByRole('button', { name: /Show balances/ })
      .first()
      .click(),
  );
  await expect(totalOn(second, HOME_TOTAL).locator('[role=img]')).toBeVisible();
  await other.close();
});

test(`${J}, with the user-venue door off: the total's Assets link opens the Assets room with the same total and the same holdings`, async ({
  page,
}) => {
  test.setTimeout(120_000);
  await signIn(page, who);
  await showsBankTotal(page, '/', HOME_TOTAL, usd);
  const onHome = await spokenTotal(page, HOME_TOTAL);
  // The total's own link, in Where you stand, not the Money door in the top bar.
  await openHow(page);
  await page.getByTestId('home-where').getByRole('link', { name: 'Money', exact: true }).click();
  await expect(page).toHaveURL(/\/money(\?|#|$)/);
  // The same reading of the bank's valuation that Home showed, or a newer one if a price moved since.
  await expect
    .poll(async () => {
      const shown = await spokenTotal(page, '[data-testid="money-total"]');
      return shown === onHome || shown === usd(await bankSummary()) ? 'same' : `assets ${shown}, home ${onHome}`;
    })
    .toBe('same');
  for (const asset of ['USDT', 'BTC', 'EUR']) await expect(page.locator('main').getByText(asset, { exact: true }).first()).toBeVisible();
});

test(`${J}, part of #5, checked on our own ledger: Recent activity lists the three newest movements to the last digit, each opening its record; an empty account says so`, async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await signIn(page, who);
  await page.goto('/');
  await openMore(page);
  const list = page.locator('section[aria-labelledby="home-activity-title"]');
  await expect(list.getByRole('heading', { name: /Recent activity/ })).toBeVisible();
  const rows = list.getByTestId('home-activity__row');
  await expect(rows).toHaveCount(3);
  // Newest first: the four TEST deposits went in as USDT 1000, BTC 0.01, EUR 25, then USDT 0.123456789012345678.
  await expect(rows.nth(0)).toContainText('+0.123456789012345678 USDT');
  await expect(rows.nth(1)).toContainText('+25 EUR');
  await expect(rows.nth(2)).toContainText('+0.01 BTC');
  // The stack's TEST funding posts on its own rail, which the list names as welcome funds.
  for (let i = 0; i < 3; i++) await expect(rows.nth(i).getByTestId('home-activity__kind')).toHaveText(/^(Deposit|Welcome funds)$/);
  await expect(list.getByRole('link', { name: 'Money', exact: true })).toHaveAttribute('href', '/money/activity');

  // Each row opens that movement's own record: three different links, each landing on the record its id names.
  const assets = ['USDT', 'EUR', 'BTC'];
  const hrefs = [];
  for (let i = 0; i < 3; i++) hrefs.push(await rows.nth(i).getAttribute('href'));
  for (const href of hrefs) expect(href).toMatch(/^\/money\/activity\/.+/);
  expect(new Set(hrefs).size).toBe(3);
  for (let i = 0; i < 3; i++) {
    if (i > 0) {
      await page.goto('/');
      await openMore(page);
      await expect(rows).toHaveCount(3);
    }
    await expect(rows.nth(i)).toHaveAttribute('href', hrefs[i]);
    await rows.nth(i).click();
    await expect(page).toHaveURL(hrefs[i]);
    // The record it opens is that movement's own (its record number is the row's id), in the row's asset.
    await expect(page.locator('main')).toContainText(decodeURIComponent(hrefs[i].slice('/money/activity/'.length)));
    await expect(page.locator('main')).toContainText(assets[i]);
  }

  // A new, verified account with nothing in it has nothing to list, and says so instead of showing sample rows.
  const fresh = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const empty = await fresh.newPage();
  const nobody = await signUp(empty, 'hme');
  // Before verification the bank refuses the read: Home says what the card will hold once verified, not a bare
  // "couldn't load", and does not repeat the summary's own ask (one ask per page). The summary asks in Home's own
  // words, with Verify now as its main key and no Deposit key beside it (intafaced#16140).
  await empty.goto('/');
  const refused = empty.locator('section[aria-labelledby="home-activity-title"]');
  await expect(refused.locator('[data-slot="state-block"]')).toContainText('Your activity shows here once you’re verified');
  await expect(refused).not.toContainText('Couldn’t load your activity');
  await expect(refused).not.toContainText('Verify your identity first');
  await expect(empty.getByText(/Verify your identity first/)).toHaveCount(0);
  await expect(empty.getByText('Verify to see your balance and add money.', { exact: true })).toHaveCount(1);
  await expect(empty.getByTestId('home-hero').getByRole('link', { name: 'Verify now', exact: true })).toHaveAttribute(
    'href',
    '/verification',
  );
  await expect(empty.getByTestId('home-actions')).toHaveCount(0);
  await verify(empty, nobody);
  await signIn(empty, nobody);
  await empty.goto('/');
  const none = empty.locator('section[aria-labelledby="home-activity-title"]');
  await expect(none).toContainText('No activity');
  await expect(none).toContainText('Deposits, trades and transfers show here.');
  await expect(none.getByTestId('home-activity__row')).toHaveCount(0);
  await fresh.close();
});

test(`${J}, part of #5, checked on our own ledger: with the owner's number of movements blank, Recent activity says it is not set and lists none`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  // How many movements Home lists is an owner value (svc-ops home.config, OPS_HOME_RECENT_ACTIVITY_LIMIT). The stack sets
  // a TEST number for the other steps; here svc-ops restarts with it blank, and is put back after.
  await restartService('ops', { LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT: 'off' });
  try {
    await signIn(page, who);
    await page.goto('/');
    await openMore(page);
    const list = page.locator('section[aria-labelledby="home-activity-title"]');
    const unset = list.locator('[data-slot="state-block"]');
    await expect(unset).toContainText('Number of movements not set', { timeout: 30_000 });
    // The typed refusal's code, as the shared state block prints it.
    await expect(unset).toContainText('home.recent_activity_limit_unset');
    await expect(list.getByTestId('home-activity__row')).toHaveCount(0);
    // The rest of Home is unaffected.
    await expect.poll(() => spokenTotal(page, HOME_TOTAL)).toMatch(/^\$[\d,]+\.\d{2}$/);
  } finally {
    await restartService('ops', { LOCAL_STACK_OPS_HOME_RECENT_ACTIVITY_LIMIT: undefined });
  }
});

test(`${J}, part of #5, checked on our own ledger: a failed activity read says so with Try again, and the rest of Home is unaffected`, async ({
  page,
}) => {
  test.setTimeout(300_000);
  // The bank restarts with its TEST fault on (BANK_ACTIVITY_TEST_FAULT): every read of the ledger's history fails inside
  // the running bank, while its balances still answer. Put back after.
  await restartService('bank', { LOCAL_STACK_BANK_ACTIVITY_FAULT: 'on' });
  try {
    await signIn(page, who);
    await page.goto('/');
    await openMore(page);
    const list = page.locator('section[aria-labelledby="home-activity-title"]');
    const failed = list.locator('[data-slot="state-block"]');
    await expect(failed).toContainText('Couldn’t load your activity.', { timeout: 30_000 });
    await expect(failed.getByRole('button', { name: /Try again/ })).toBeVisible();
    await expect(list.getByTestId('home-activity__row')).toHaveCount(0);
    // The rest of Home is unaffected: the total is the bank's own figure to the cent, and Needs you still answers.
    await expect.poll(() => spokenTotal(page, HOME_TOTAL)).toBe(usd(await bankSummary()));
    await needsYou(page).settled();
  } finally {
    await restartService('bank', { LOCAL_STACK_BANK_ACTIVITY_FAULT: undefined });
  }
  // With the bank reading again, Try again lists the movements.
  const list = page.locator('section[aria-labelledby="home-activity-title"]');
  await list.getByRole('button', { name: /Try again/ }).click();
  await expect(list.getByTestId('home-activity__row')).toHaveCount(3, { timeout: 30_000 });
});

/** A new person, verified by the stack's TEST operators and signed in again, on a page of their own. */
async function approvedPerson(browser, prefix) {
  const context = await browser.newContext({ baseURL: ORIGIN, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const who = await signUp(page, prefix);
  await verify(page, who);
  await signIn(page, who);
  return { who, page, context };
}

/** The content seed's BTC-backed USDT loan product's maximum loan-to-value, which #7's TEST warning level sits under. */
const TEST_PRODUCT_MAX_LTV_BPS = 5000; // TEST_LOANS in tooling/scripts/local-test-seed.mjs

/** Basis points as the bank writes a ratio ("0.6543"), and as Home shows it ("65.43%"), without a float. */
const bpsRatio = (bps) => {
  const part = String(bps % 10_000)
    .padStart(4, '0')
    .replace(/0+$/, '');
  return `${Math.trunc(bps / 10_000)}${part ? `.${part}` : ''}`;
};
const bpsPercent = (bps) => {
  const part = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return `${Math.trunc(bps / 100)}${part ? `.${part}` : ''}%`;
};

/**
 * A TEST loan of 100 USDT on the content seed's BTC-backed product, opened by `fresh` about as close to its margin call
 * as a new loan may go, the bank publishing `level` as its margin warning level. Its id is the step's business key.
 */
async function loanNearItsCall(client, fresh, step, level) {
  // The bank's TEST loan product from the stack's content seed, with the bands it publishes to borrowers.
  const products = await client.get(`/api/bank/trpc/loans.products?input=${encodeURIComponent(JSON.stringify({ limit: 50 }))}`);
  expect(products.status, JSON.stringify(products.body).slice(0, 300)).toBe(200);
  const product = products.body.result.data.find((row) => row.collateralAssetId === 'BTC' && row.debtAssetId === 'USDT');
  expect(product, 'the TEST content seed publishes a BTC-backed USDT loan product').toBeTruthy();
  // The level as the bank holds it, read from its own record: svc-bank publishes the owner's margin warning level
  // (BANK_MARGIN_WARNING_LTV_BPS) on each loan product, a number of basis points when set and null when blank.
  expect(product).toHaveProperty('marginWarningLtvBps', level);
  expect(product.maxLtvBps).toBeLessThan(product.marginCallLtvBps);

  // A loan opened near the product's maximum loan-to-value: the bank's own quote for 100 USDT names the smallest pledge
  // it accepts, so the loan starts about as close to its margin call band as a new loan may.
  const quoted = await client.get(
    `/api/bank/trpc/loans.quote?input=${encodeURIComponent(JSON.stringify({ productId: product.id, principal: '100' }))}`,
  );
  expect(quoted.status, JSON.stringify(quoted.body).slice(0, 300)).toBe(200);
  const quote = quoted.body.result.data;
  expect(quote.maxLtvBps).toBe(product.maxLtvBps);
  // Two percent over the smallest pledge, so a tick of the TEST maker's BTC price between the quote and the open does not
  // refuse the loan; it still starts within a few points of the maximum. Rounded up to a whole satoshi.
  const sat = 10n ** 10n;
  const pledge = fromUnits((((toUnits(quote.requiredCollateral) * 102n) / 100n + sat - 1n) / sat) * sat);
  expect(fund(fresh.email, 'BTC', pledge).tx).toBeTruthy();
  const opened = await client.post('/api/bank/trpc/loans.open', {
    // The loan's id is its business key, named by this step and person, so a retried step meets the same loan.
    loanId: businessUuid(`${J}-${step}-loan:${fresh.handle}`),
    productId: product.id,
    collateralAmount: pledge,
    principal: '100',
  });
  expect(opened.status, JSON.stringify(opened.body).slice(0, 300)).toBe(200);
  const loan = opened.body.result.data;
  expect(loan.status).toBe('active');
  // The server's loan-to-value: past the healthy start of the band, short of the call.
  expect(loan.ltvBps).toBeGreaterThan(product.maxLtvBps - 500);
  expect(loan.ltvBps).toBeLessThan(product.marginCallLtvBps);
  return { product, loan };
}

test(`${J} #7 with a loan over the owner's margin warning level, the list shows it as a warning with the bank's own server loan-to-value`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // The bank restarts with a TEST warning level, which it takes only with the custodial layer on (this file's switch):
  // ten points under the content seed product's maximum loan-to-value, so a loan opened near that maximum is over it
  // and still short of its call. Put back after.
  const level = TEST_PRODUCT_MAX_LTV_BPS - 1000;
  await restartService('bank', { LOCAL_STACK_BANK_MARGIN_WARNING_LTV_BPS: String(level) });
  try {
    const { who: fresh, page, context } = await approvedPerson(browser, 'hmw');
    const { work, rows, settled } = needsYou(page);
    const client = await api(fresh);
    const { product, loan } = await loanNearItsCall(client, fresh, 7, level);
    expect(product.maxLtvBps, 'the content seed product this level was set from').toBe(TEST_PRODUCT_MAX_LTV_BPS);
    expect(level).toBeLessThan(product.marginCallLtvBps);
    expect(loan.ltvBps).toBeGreaterThan(level);

    // The bank's answer names this loan once, as a warning, with the loan-to-value its own health read gives for it,
    // and Home shows that row with that figure. A tick of the TEST maker's BTC price moves both, so they are read again
    // until one reading of each agrees.
    await expect(async () => {
      const listed = await client.get('/api/bank/trpc/workItems.list');
      expect(listed.status, JSON.stringify(listed.body).slice(0, 300)).toBe(200);
      const health = await client.get('/api/bank/trpc/loans.health');
      expect(health.status, JSON.stringify(health.body).slice(0, 300)).toBe(200);
      const ltvBps = health.body.result.data.loans.find((row) => row.loanId === loan.loanId).ltvBps;
      expect(ltvBps).toBeGreaterThan(level);
      expect(listed.body.result.data.items.filter((item) => item.kind === 'margin_health')).toEqual([
        {
          id: `margin_health:${loan.loanId}`,
          kind: 'margin_health',
          source: 'bank',
          severity: 'warning',
          titleKey: 'bank.margin.warning',
          link: '/bank/loans',
          ratio: bpsRatio(ltvBps),
        },
      ]);
      await page.goto('/');
      await settled();
      const row = rows.and(work.locator('[data-kind="margin_health"]'));
      await expect(row).toHaveCount(1);
      await expect(row).toHaveAttribute('data-severity', 'warning');
      await expect(row).toContainText('Your loan is nearing its margin call');
      await expect(row).toContainText(`Loan-to-value ${bpsPercent(ltvBps)}`);
      const again = await client.get('/api/bank/trpc/loans.health');
      expect(again.body.result.data.loans.find((r) => r.loanId === loan.loanId).ltvBps).toBe(ltvBps);
    }).toPass({ timeout: 60_000 });
    await openHow(page);
    await stepPicture(page);
    await context.close();
  } finally {
    await restartService('bank', { LOCAL_STACK_BANK_MARGIN_WARNING_LTV_BPS: undefined });
  }
});

test(`${J} #8 with the margin warning level blank, a loan as close to its margin call as a new loan may go adds no margin item to the list`, async ({
  browser,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  const { who: fresh, page, context } = await approvedPerson(browser, 'hmm');
  const { work, settled } = needsYou(page);
  const client = await api(fresh);
  // A loan opened as close to its margin call as a new loan may go: any warning level below the call band would list it;
  // with the level blank, only a loan already in a call is listed, and this one is not.
  await loanNearItsCall(client, fresh, 8, null);

  // The bank's own answer for this person holds no margin item and no refusal, and Home's list shows none and no error.
  const bankItems = await client.get('/api/bank/trpc/workItems.list');
  expect(bankItems.status, JSON.stringify(bankItems.body).slice(0, 300)).toBe(200);
  expect(bankItems.body.result.data.items.filter((item) => item.kind === 'margin_health')).toEqual([]);
  await page.goto('/');
  await settled();
  await expect(work.locator('[data-kind="margin_health"]')).toHaveCount(0);
  await openHow(page);
  await expect(work.getByText(/Nothing needs you right now\./)).toBeVisible();
  await stepPicture(page);
  await context.close();
});

/** The TEST USDT #6 puts into INTAFACED's own ledger, and the TEST USDC the TEST venue then credits to the trading account. */
const LEDGER_USDT = '100';
const VENUE_USDC = '25';

test(`${J} #6 on our own ledger: a brand-new account's Get started list has register done and the rest open with links; a deposit the venue reports in the trading account turns Add money done on the next load and a deposit into our own ledger does not; the tile goes when all five are done; a cleared browser changes nothing`, async ({
  browser,
  stepPicture,
}) => {
  // Two restarts of svc-trade around the step: the user-venue door on, then off again.
  test.setTimeout(600_000);
  // Passkeys belong to the stack's relying party, localhost, so this person uses the app there.
  const context = await browser.newContext({ baseURL: PASSKEY_ORIGIN, viewport: { width: 1440, height: 900 } });
  const cleared = async (page) => {
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });
    await page.reload();
  };
  try {
    // The launch model for this step: svc-trade's user-venue door on, which starts the stack's TEST venue. It is put back
    // off after the step, so every other step of this file runs with the door off as before.
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
    const page = await context.newPage();
    const fresh = await signUp(page, 'hmg');
    await page.goto('/');
    const open = await startedSteps(page);
    expect(statuses(open)).toEqual({ register: 'done', secure: 'todo', deposit: 'todo', trade: 'todo', alert: 'todo' });
    expect(open.secure.href).toBe('/uc/safe');
    expect(open.deposit.href).toBe('/wallet/venue');
    expect(open.trade.href).toBe('/trade/buy');
    expect(open.alert.href).toBe('/notifications?view=alerts');
    // Identity verification is not among them: no step of the tile is it, and none leads to Verification.
    expect(Object.keys(open)).not.toContain('verify');
    await expect(page.locator('section[aria-labelledby="home-started-title"] a[href^="/verification"]')).toHaveCount(0);
    await expect(page.getByTestId('home-started__count')).toHaveText('1 of 5 done');

    // Nothing is kept in the browser: with its storage cleared, the same steps come back from the account.
    await cleared(page);
    expect(statuses(await startedSteps(page))).toEqual(statuses(open));

    // Verified, then TEST money into INTAFACED's own ledger. The ledger holds it, and Add money stays open: only
    // verification is done on the next load.
    await verify(page, fresh);
    await signIn(page, fresh);
    expect(fund(fresh.email, 'USDT', LEDGER_USDT).tx).toBeTruthy();
    const client = await api(fresh);
    const ledgerUsdt = async () => toUnits((await client.balances()).USDT?.total ?? '0');
    await expect.poll(async () => (await ledgerUsdt()) === toUnits(LEDGER_USDT), { timeout: 20_000 }).toBe(true);
    const verified = { register: 'done', secure: 'todo', deposit: 'todo', trade: 'todo', alert: 'todo' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(verified);

    // The person connects a wallet: its venue account is their trading account. The venue's own record holds nothing in
    // it yet, so Add money is still open.
    const owner = await connectsWallet(browser, fresh, testWalletKey());
    expect((await venueRecord(owner, '/balances')).value.filter((balance) => !sameDecimal(balance.total, '0'))).toEqual([]);
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(verified);

    // TEST money into the trading account at the venue (the TEST venue's deposit control, keyed by this person's own
    // chain-transfer-shaped reference). The venue's own record reports it, and on the next load Add money is done.
    const depositRef = `${CHAIN_ID}:0x${createHash('sha256').update(`${J}-6-venue-deposit:${fresh.handle}`).digest('hex')}:0`;
    expect(await testDeposit(owner, 'USDC', VENUE_USDC, depositRef)).toBe(true);
    expect(sameDecimal((await venueBalance(owner, 'USDC')).total, VENUE_USDC)).toBe(true);
    const funded = { ...verified, deposit: 'done' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(funded);
    await expect(page.getByTestId('home-started__count')).toHaveText('2 of 5 done');
    await openHow(page);
    await stepPicture(page);
    // The venue's deposit posted nothing to our ledger, which still holds what was put there and no more.
    expect(await ledgerUsdt()).toBe(toUnits(LEDGER_USDT));
    expect((await client.balances()).USDC?.total ?? '0').toMatch(/^0(\.0+)?$/);

    // A passkey from Security and a price alert: five done, the first trade still open.
    await virtualAuthenticator(page);
    await addPasskey(page);
    // A sign-in of its own for the calls that follow: the one above may have run out by now.
    const trader = await api(fresh);
    const alert = await trader.post('/api/notify/trpc/notify.createAlert', {
      marketId: 'BTC-USDT',
      direction: 'above',
      targetPrice: '10000000',
    });
    expect(alert.status, JSON.stringify(alert.body).slice(0, 300)).toBe(200);
    const allButTrade = { ...funded, secure: 'done', alert: 'done' };
    await page.goto('/');
    expect(statuses(await startedSteps(page))).toEqual(allButTrade);
    await expect(page.getByTestId('home-started__count')).toHaveText('4 of 5 done');

    // Still nothing kept in the browser: cleared again, the same four are done, Add money from the venue's record.
    await cleared(page);
    expect(statuses(await startedSteps(page))).toEqual(allButTrade);

    // A first trade on the real book.
    const { ask } = await bestPrices();
    const buy = await trader.post('/api/v1/orders', {
      symbol: 'BTC/USDT',
      type: 'limit',
      side: 'buy',
      amount: '0.0001',
      price: ask,
      timeInForce: 'IOC',
      clientOrderId: `${J}-6-${fresh.handle}`,
    });
    expect(buy.status, JSON.stringify(buy.body).slice(0, 300)).toBeLessThan(300);
    await expect.poll(async () => (await openOrders(fresh)).length, { timeout: 20_000 }).toBe(0);
    await expect.poll(async () => toUnits((await trader.balances()).BTC?.total ?? '0') > 0n, { timeout: 20_000 }).toBe(true);

    // Every step done: the tile has nothing left to say and is gone, on a Home that is drawn. A visit draws the tile
    // while its steps are read (none before this one found it complete), so it leaves only once all five are done.
    const tile = page.locator('section[aria-labelledby="home-started-title"]');
    await page.goto('/');
    await openMore(page);
    await homeDrawn(page);
    await expect(tile).toHaveCount(0, { timeout: 20_000 });
    // And it stays gone with the browser cleared: a new visit draws it while it reads, then every step answers done.
    await cleared(page);
    await openMore(page);
    await homeDrawn(page);
    await expect(tile).toHaveCount(0, { timeout: 20_000 });
  } finally {
    await restartService('trade', { LOCAL_STACK_USER_VENUE: 'off' });
    await context.close();
  }
});
