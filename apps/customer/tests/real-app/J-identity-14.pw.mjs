// World: book, freeze, gates
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test, expect } from './journey.mjs';
import { ADMIN, founderSignIn } from './admin.mjs';
import { fundedTrader, openDesk, openOrders, reviewLimit, signIn } from './desk.mjs';
import { api, mailedLines, signOutBrowser, signUpInBrowser, tool } from './stack.mjs';
import { openAccountDetails } from './account-details.mjs';

// J-identity-14, in the running app (docs/roadmap/journeys.json): my account is restricted and I appeal.
// Starts signed in, with staff having restricted the account with a reason. Ends with the appeal decided by someone other
// than the person who restricted, and the restriction lifted or upheld with a reason the person can read. Moves no money.
// Independent tests (OWNER 212): every clause of each step's words is checked. Where the product has no part yet, the
// test names what the person sees and the stack tool that sets it up, so the builder has stable names to build to:
//   local-test-gates.mjs account-close <handle> grace <reasonCode> <days>   a staff close with a grace date
//   local-test-gates.mjs account-close <handle> final <reasonCode>          a final staff closure
const J = 'J-identity-14';

const OWNER_VALUES = JSON.parse(
  readFileSync(new URL('../../../../tooling/profiles/test-owner-values/identity.json', import.meta.url), 'utf8'),
).values;
/** Every entry of an owner reason list in identity's TEST owner values, as identity returns its words. */
function ownerReasons(setting) {
  return JSON.parse(OWNER_VALUES[setting].value).map((r) => ({ code: r.code, text: r.reason, guidance: r.guidance }));
}
const [TRADING_REASON] = ownerReasons('IDENTITY_TRADING_RESTRICTION_REASONS');
const [LIFT_REASON, UPHOLD_REASON] = ownerReasons('IDENTITY_APPEAL_DECISION_REASONS');
const WINDOW_DAYS = OWNER_VALUES.IDENTITY_APPEAL_WINDOW_DAYS.value;
// A closure reason from identity's fixed closure list, and the words the status page gives it.
const CLOSE_REASON = { code: 'other', words: 'another reason' };
const GRACE_DAYS = 14;
/** The bank's withdrawal guard, asked as the address form asks it before any code: may this person send to this address? */
const WITHDRAW_TO = '0x52908400098527886E0F7030069857D2E4169EE7';
const withdrawalCheck = (session) =>
  session.get(`/api/bank/trpc/ramps.destinations.check?input=${encodeURIComponent(JSON.stringify({ ref: WITHDRAW_TO }))}`);

function person(prefix = 'ap') {
  const handle = `${prefix}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
  return { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
}

/** Staff restrict this person's trading with the TEST reason, through identity's own two-person door. */
function restrictTrading(handle) {
  expect(tool('local-test-gates.mjs', 'trading-restrict', handle, 'restrict', TRADING_REASON.code)).toMatch(
    /OK .* trading restrict: changed/,
  );
}

/** A fresh TEST person signed up in this browser, whose trading staff restricted with the TEST reason. */
async function restricted(page, prefix) {
  const who = person(prefix);
  await signUpInBrowser(page, who);
  restrictTrading(who.handle);
  lifts.add(who.handle);
  return who;
}

/** Identity's own record of this person's appeals and status, read with their session. */
async function readBack(client) {
  const appeals = await client.get('/api/identity/trpc/accountAppeal.mine');
  expect(appeals.status, JSON.stringify(appeals.body)).toBe(200);
  const status = await client.get('/api/identity/trpc/accountStatus.mine');
  expect(status.status, JSON.stringify(status.body)).toBe(200);
  return { mine: appeals.body.result.data, status: status.body.result.data };
}

/** File an appeal from the account status page, and see it listed as waiting. */
async function fileAppeal(page, text) {
  await openAccountDetails(page);
  const panel = page.getByTestId('account-appeals');
  await expect(panel.getByText(`You can appeal within ${WINDOW_DAYS} days of the restriction starting.`)).toBeVisible();
  const submitted = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/accountAppeal.submit'));
  await panel.getByLabel('Why should this be lifted?').fill(text);
  await panel.getByRole('button', { name: 'Send appeal' }).click();
  expect((await submitted).status()).toBe(200);
  await expect(panel.getByRole('status')).toHaveText('Your appeal was sent. We will tell you the decision.');
  const listed = panel.getByTestId('account-appeals__appeal');
  await expect(listed).toHaveCount(1);
  await expect(listed).toHaveAttribute('data-status', 'submitted');
  await expect(listed).toContainText('Waiting for a decision');
  return panel;
}

/** A new limit order sent from the desk, and the desk's answer to it. */
async function sendOrder(page) {
  const sent = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/orders' && r.request().method() === 'POST');
  // 10 USDT at a fixed TEST price: over the market's minimum, under the TEST balance; the book is not needed.
  const review = await reviewLimit(page, 'buy', '10000.00', '0.001');
  await review.getByRole('button', { name: 'Confirm buy' }).click();
  return sent;
}

// Each account once: a restore runs identity's two-person approval, so a repeat only costs time.
const lifts = new Set();
test.afterAll(() => {
  // One restore per restricted account, each a proposal, an approval and the change: more than the default hook time.
  test.setTimeout(300_000);
  // Leave no journey account restricted if a test stopped before its own lift.
  for (const handle of lifts) {
    try {
      tool('local-test-gates.mjs', 'trading-restrict', handle, 'restore');
    } catch {
      // Already lifted, or never restricted.
    }
  }
});

// ── The platform posting freeze, as the founders' freeze desk does it (A asks, B approves, A runs) ─────────────────────

const founders = { a: null, b: null };
async function founderPages(browser) {
  for (const key of ['a', 'b']) {
    if (founders[key]) continue;
    founders[key] = await (await browser.newContext()).newPage();
    await founderSignIn(founders[key], key);
    await founders[key].goto(`${ADMIN}/`, { waitUntil: 'load' });
  }
  return founders;
}
const freezeStep = (page, body) =>
  page.evaluate(async (payload) => {
    const session = await (await fetch('/api/session', { cache: 'no-store' })).json();
    const res = await fetch('/api/ledger-freeze', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-intafaced-csrf': session.csrf },
      body: JSON.stringify(payload),
    });
    return { status: res.status, body: await res.json() };
  }, body);
const decode = (text) => JSON.parse(Buffer.from(text.slice('ifa1.'.length), 'base64url').toString('utf8'));
const readFreeze = (page) => page.evaluate(async () => (await fetch('/api/ledger-freeze', { cache: 'no-store' })).json());
async function setPostingFreeze(browser, frozen) {
  const { a, b } = await founderPages(browser);
  const record = await readFreeze(a);
  expect(record.ok, JSON.stringify(record)).toBe(true);
  if (record.state.frozen === frozen) return;
  const version = record.state.version;
  const request = frozen
    ? { kind: 'ledger.freeze', reason: `LOCAL TEST ${J} #2 posting freeze`, version }
    : { kind: 'ledger.unfreeze', version };
  const confirm = frozen ? 'FREEZE LEDGER' : 'UNFREEZE LEDGER';
  const proposed = await freezeStep(a, { step: 'propose', request, confirm });
  expect(proposed.body.ok, JSON.stringify(proposed.body)).toBe(true);
  const packet = decode(proposed.body.packet);
  const approved = await freezeStep(b, { step: 'approve', request, confirm, approvalId: packet.approvalId });
  expect(approved.body.ok, JSON.stringify(approved.body)).toBe(true);
  const ran = await freezeStep(a, { step: 'execute', request, confirm, approvalId: packet.approvalId, operationId: packet.operationId });
  expect(ran.body.ok, JSON.stringify(ran.body)).toBe(true);
  expect((await readFreeze(a)).state.frozen).toBe(frozen);
}
let freezeOn = false;
// A freeze left on refuses every later journey's posts on this stack, so a test that stopped inside one lifts it here.
test.afterEach(async ({ browser }) => {
  if (!freezeOn) return;
  founders.a = null;
  founders.b = null;
  await setPostingFreeze(browser, false);
  freezeOn = false;
});
test.afterAll(async () => {
  for (const key of ['a', 'b']) await founders[key]?.context().close();
});

// ── The steps ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test(`${J} #1 signs in to a restricted account: the status page shows the state, the stored reason in plain words and what is blocked; a staff close with a grace date lets me withdraw but not trade until the date`, async ({
  page,
}) => {
  test.setTimeout(360_000);
  // Restricted: staff restricted trading with the TEST reason; the person signs in and opens the status page.
  const who = person('apr');
  await signUpInBrowser(page, who);
  restrictTrading(who.handle);
  lifts.add(who.handle);
  await signOutBrowser(page.context());
  await signIn(page, who);
  await openAccountDetails(page);
  const status = page.getByTestId('account-status');
  // The state.
  await expect(status.getByTestId('account-status__state')).toHaveAttribute('data-state', 'restricted');
  await expect(status.getByTestId('account-status__state')).toHaveText('Some actions are restricted on your account.');
  // The stored reason code, in plain words: the owner's sentence and next step for it, never the code itself.
  const client = await api(who);
  const stored = (await readBack(client)).status.restrictions.filter((r) => r.kind === 'trading_restricted');
  expect(stored.map((r) => r.owner)).toEqual([TRADING_REASON]);
  const row = status.getByTestId('account-status__restrictions').locator('li[data-kind="trading_restricted"]');
  await expect(row).toHaveAttribute('data-reason', TRADING_REASON.code);
  await expect(row).toContainText(TRADING_REASON.text);
  await expect(row).toContainText(`Next: ${TRADING_REASON.guidance}`);
  await expect(status).not.toContainText(TRADING_REASON.code);
  // The actions blocked.
  await expect(status.getByTestId('account-status__cannot').locator('li')).toHaveText(['Trade']);

  // A staff close with a grace date: until the date the person can withdraw but not trade, and the page says until when.
  // A verified person holding TEST USDT, so there is something left to withdraw and an order reaches identity's check.
  await signOutBrowser(page.context());
  const closing = await fundedTrader(page, 'apc', '100');
  expect(tool('local-test-gates.mjs', 'account-close', closing.handle, 'grace', CLOSE_REASON.code, String(GRACE_DAYS))).toMatch(
    /OK .* account close: closed/,
  );
  // The close left the person signed in: their session still reads identity.
  const closingClient = await api(closing);
  const record = (await readBack(closingClient)).status;
  expect(record.state).toBe('closed');
  const graceUntil = record.restrictions.find((r) => r.kind === 'closed')?.graceUntil;
  expect(graceUntil, 'the close carries its grace date').toBeTruthy();
  const days = (Date.parse(graceUntil) - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(GRACE_DAYS - 1);
  expect(days).toBeLessThanOrEqual(GRACE_DAYS);
  // Identity's own record: a send out stays open until the date, trading does not.
  expect(record.canStill).toContain('withdraw_to_address');
  expect(record.canStill).toContain('sign_in');
  expect(record.cannot).toEqual([{ action: 'trade', kind: 'closed' }]);
  // Withdraw: the bank's withdrawal guard still lets the person go on to send to an address until the date.
  const withdraw = await withdrawalCheck(closingClient);
  expect(withdraw.status, JSON.stringify(withdraw.body).slice(0, 300)).toBe(200);
  expect(withdraw.body.result.data.address).toBe('ok');
  // Not trade: an order sent from the desk is refused by identity's trading check, and nothing rests.
  await openDesk(page, closing);
  const answer = await sendOrder(page);
  expect(answer.status()).toBe(403);
  expect((await answer.json()).intafacedCode).toBe('trade.account_restricted');
  expect(await openOrders(closing)).toEqual([]);
  // The status page, signed in after the close: the date, the close's reason in plain words, and what is still open.
  await openAccountDetails(page);
  const closingStatus = page.getByTestId('account-status');
  await expect(closingStatus.getByTestId('account-status__state')).toHaveAttribute('data-state', 'closed');
  await expect(closingStatus.getByTestId('account-status__state')).toHaveAttribute('data-grace-until', graceUntil);
  await expect(closingStatus.getByTestId('account-status__state')).toContainText('you can withdraw what is left, but you cannot trade');
  const closedRow = closingStatus.getByTestId('account-status__restrictions').locator('li[data-kind="closed"]');
  await expect(closedRow).toContainText(`Reason: ${CLOSE_REASON.words}.`);
  await expect(closedRow).toHaveAttribute('data-reason', CLOSE_REASON.code);
  await expect(closingStatus.getByTestId('account-status__can')).toContainText('Start a send to a withdrawal address');
  await expect(closingStatus.getByTestId('account-status__cannot').locator('li')).toHaveText(['Trade']);
});

test(`${J} #2 opens a refusal on any screen: the same reason wording everywhere`, async ({ page }) => {
  test.setTimeout(360_000);
  // A verified person with TEST USDT, so each trade reaches the trading check: the restriction is what refuses it.
  const who = await fundedTrader(page, 'apw', '100');
  restrictTrading(who.handle);
  lifts.add(who.handle);
  const client = await api(who);
  const before = (await client.balances()).USDT;
  // The words the status page gives the stored reason: the owner's sentence and its next step, never the code.
  const reasonWords = `${TRADING_REASON.text} Next: ${TRADING_REASON.guidance}`;
  /** One refusal screen: it says trading is on hold, gives the stored reason in the status page's words, and no code. */
  async function sameWords(where, surface) {
    await expect(surface.getByText('Trading is on hold on your account'), where).toBeVisible();
    const reason = surface.getByTestId('trading-hold-reason');
    await expect(reason, where).toHaveCount(1);
    await expect(reason, where).toHaveText(reasonWords);
    await expect(surface, where).not.toContainText(TRADING_REASON.code);
  }

  // The status page: the wording every refusal screen must match.
  await signIn(page, who);
  await openAccountDetails(page);
  const row = page.getByTestId('account-status__restrictions').locator('li[data-kind="trading_restricted"]');
  await expect(row).toContainText(TRADING_REASON.text);
  await expect(row).toContainText(`Next: ${TRADING_REASON.guidance}`);

  // The spot desk: a limit order is refused by identity's trading check, and nothing rests.
  await openDesk(page, who);
  const answer = await sendOrder(page);
  expect(answer.status()).toBe(403);
  expect((await answer.json()).intafacedCode).toBe('trade.account_restricted');
  await sameWords('the spot desk', page.getByTestId('dk-note--bad'));
  await expect(page.getByRole('main')).not.toContainText('trade.account_restricted');
  expect(await openOrders(who)).toEqual([]);

  // The Buy screen: a 10 USD buy of BTC is refused by the same check.
  await page.goto('/trade/buy?asset=BTC&side=buy');
  const buy = page.getByTestId('buy-card');
  await buy.getByLabel('Amount in USD').fill('10');
  const bought = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/orders' && r.request().method() === 'POST');
  await buy.getByRole('button', { name: 'Review buy' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm buy' }).click();
  const buyAnswer = await bought;
  expect(buyAnswer.status()).toBe(403);
  expect((await buyAnswer.json()).intafacedCode).toBe('trade.account_restricted');
  await sameWords('the Buy screen', buy);
  await expect(page.getByTestId('receipt')).toHaveCount(0);

  // The Convert screen: converting 10 USDT to BTC is refused by the same check, in the review it was sent from.
  await page.goto('/trade/convert');
  const convert = page.getByRole('region', { name: 'Convert', exact: true });
  const chooser = page.getByRole('dialog', { name: 'Choose an asset' });
  const coin = (ticker) =>
    chooser.getByTestId('picker__row').filter({ has: page.getByTestId('picker__ticker').getByText(ticker, { exact: true }) });
  await convert.getByRole('button', { name: 'Change the From asset' }).click();
  await coin('USDT').click();
  await convert.getByRole('button', { name: 'Change the To asset' }).click();
  await coin('BTC').click();
  await convert.getByRole('textbox', { name: 'Amount to convert' }).fill('10');
  await convert.getByRole('button', { name: 'Preview conversion' }).click();
  const reviewing = page.getByRole('alertdialog', { name: 'Review conversion' });
  const go = reviewing.getByRole('button', { name: /^(Convert now|Accept new price)$/ });
  if ((await go.innerText()) === 'Accept new price') await go.click();
  const converted = page.waitForResponse((r) => /convert\.accept/.test(r.url()));
  await reviewing.getByRole('button', { name: 'Convert now' }).click();
  expect(JSON.stringify(await (await converted).json())).toContain('trade.account_restricted');
  await sameWords('the Convert screen', reviewing);
  await expect(page.getByTestId('cvt-receipt')).toHaveCount(0);

  // Refused everywhere, nothing moved.
  expect((await client.balances()).USDT).toEqual(before);
});

test(`${J} #2 ledger.frozen shows the platform message and never "account restricted"`, async ({ page, browser }) => {
  test.setTimeout(360_000);
  // A verified sender with TEST USDT and a recipient: the platform freeze, not a missing level or balance, refuses it.
  const recipient = person('apt');
  const other = await browser.newContext();
  try {
    await signUpInBrowser(await other.newPage(), recipient);
  } finally {
    await other.close();
  }
  const who = await fundedTrader(page, 'apf', '100');
  await signIn(page, who);
  const client = await api(who);
  const before = (await client.balances()).USDT;
  try {
    freezeOn = true;
    await setPostingFreeze(browser, true);
    await page.goto('/pay');
    const to = page.getByRole('textbox', { name: 'Handle', exact: true });
    await to.fill(recipient.handle);
    await to.press('Tab');
    await expect(page.getByTestId('recipient-handle').first()).toHaveText(`@${recipient.handle}`);
    await page.getByLabel('Amount to send').fill('5');
    await page.getByTestId('pay-review').click();
    const sent = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/transfers.toUser') && r.request().method() === 'POST');
    await page.getByTestId('pay-send').click();
    const answer = await sent;
    expect(JSON.stringify(await answer.json())).toContain('ledger.frozen');
    // The platform message, where Pay answers the send (the confirmation dialog's alert), and nowhere on the page a word
    // that makes it this account's restriction.
    const shown = page.getByRole('alertdialog').getByRole('alert');
    await expect(shown).toContainText('Money movement is paused for everyone');
    await expect(shown).toContainText(
      'Money movement is paused across the platform right now. Your account is not on hold. Nothing was done.',
    );
    await expect(page.locator('body')).not.toContainText(/account (is )?restricted|restricted on your account|restricted/i);
    await expect(page.getByTestId('pay-receipt')).toHaveCount(0);
    expect((await client.balances()).USDT).toEqual(before);
  } finally {
    await setPostingFreeze(browser, false);
    freezeOn = false;
  }
});

test(`${J} #3 files an appeal: one open appeal at a time, a second is refused, a final closure refuses with "appeal not allowed"`, async ({
  page,
}) => {
  test.setTimeout(240_000);
  const who = await restricted(page, 'apf');
  const client = await api(who);
  const panel = await fileAppeal(page, 'TEST: I only placed ordinary orders.');

  // Identity holds exactly that one appeal, open, for this restriction.
  const first = await readBack(client);
  expect(first.mine.windowDays).toBe(Number(WINDOW_DAYS));
  expect(first.mine.appeals).toHaveLength(1);
  expect(first.mine.appeals[0]).toMatchObject({
    restriction: 'trading_restricted',
    status: 'submitted',
    text: 'TEST: I only placed ordinary orders.',
    decision: null,
  });
  // While it is open the page offers no second form.
  await expect(panel.getByTestId('account-appeals__form')).toHaveCount(0);
  // A second appeal, sent straight to identity, is refused by name, and nothing is added.
  const second = await client.post('/api/identity/trpc/accountAppeal.submit', {
    restriction: 'trading_restricted',
    text: 'TEST: a second appeal',
    clientRequestId: `j14-second-${who.handle}`,
  });
  expect(second.status, JSON.stringify(second.body)).toBe(409);
  expect(second.body.error.data.cause.code).toBe('identity.appeal_open');
  expect((await readBack(client)).mine.appeals).toEqual(first.mine.appeals);
  await page.reload();
  await expect(page.getByTestId('account-appeals').getByTestId('account-appeals__appeal')).toHaveCount(1);

  // A final closure: the person who tries to appeal it is told "appeal not allowed", and no appeal is kept.
  const closed = person('apx');
  await signOutBrowser(page.context());
  await signUpInBrowser(page, closed);
  expect(tool('local-test-gates.mjs', 'account-close', closed.handle, 'final', CLOSE_REASON.code)).toMatch(/OK .* account close: closed/);
  await signOutBrowser(page.context());
  await page.goto('/login');
  await page.fill('input[name=identifier]', closed.email);
  await page.fill('input[name=password]', closed.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page.getByText('This account is closed.')).toBeVisible();
  const appeal = page.getByRole('button', { name: 'Appeal this closure' });
  await expect(appeal).toBeVisible();
  // Signed out, identity proves the account with the sign-in details and refuses a closed one by name.
  const refused = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/accountAppeal.submitSignedOut'));
  await appeal.click();
  const answer = await refused;
  expect(answer.status()).toBe(412);
  expect(JSON.stringify(await answer.json())).toContain('identity.appeal_not_allowed');
  await expect(page.getByRole('alert')).toContainText('Appeal not allowed');
});

test(`${J} #4 gets a decision, upheld: the restriction stays with a reason and a notice; the person who restricted cannot decide`, async ({
  page,
}) => {
  test.setTimeout(180_000);
  // Upheld: the restriction stays, the page gives the reason in the owner's words, and a notice is mailed.
  const kept = await restricted(page, 'apu');
  const keptClient = await api(kept);
  await fileAppeal(page, 'TEST: please look again.');
  // The founder who set the restriction cannot decide its appeal: identity refuses that person by name (and its approver).
  expect(tool('local-test-gates.mjs', 'appeal-decide', kept.handle, 'uphold', UPHOLD_REASON.code, '--as-restrictor')).toMatch(
    /REFUSED .* appeal uphold: .*identity\.appeal_decider_restricted/,
  );
  expect((await readBack(keptClient)).mine.appeals[0]).toMatchObject({ status: 'submitted', decision: null, decidedAt: null });
  // A compliance operator who neither set nor approved the restriction decides.
  expect(tool('local-test-gates.mjs', 'appeal-decide', kept.handle, 'uphold', UPHOLD_REASON.code)).toMatch(/OK .* appeal uphold: upheld/);
  const upheld = await readBack(keptClient);
  expect(upheld.mine.appeals).toHaveLength(1);
  expect(upheld.mine.appeals[0]).toMatchObject({
    status: 'upheld',
    decision: { outcome: 'upheld', reason: UPHOLD_REASON },
  });
  expect(upheld.status.state).toBe('restricted');
  expect(upheld.status.restrictions.filter((r) => r.kind === 'trading_restricted').map((r) => r.owner)).toEqual([TRADING_REASON]);
  await openAccountDetails(page);
  const keptPanel = page.getByTestId('account-appeals');
  const keptRow = keptPanel.getByTestId('account-appeals__appeal');
  await expect(keptRow).toHaveAttribute('data-status', 'upheld');
  await expect(keptRow).toHaveAttribute('data-reason', UPHOLD_REASON.code);
  await expect(keptRow).toContainText('Upheld: the restriction stays');
  await expect(keptRow).toContainText(UPHOLD_REASON.text);
  await expect(keptRow).toContainText(`Next: ${UPHOLD_REASON.guidance}`);
  await expect(keptPanel).not.toContainText(UPHOLD_REASON.code);
  await expect(page.getByTestId('account-status__state')).toHaveAttribute('data-state', 'restricted');
  await expect.poll(() => mailedLines(kept.email, 'appeal-decided'), { timeout: 30_000 }).toHaveLength(1);
  expect(mailedLines(kept.email, 'appeal-decided')[0]).toMatch(/notice=appeal-decided outcome=upheld/);
});

test(`${J} #4 gets a decision, lifted: the restriction is released through four eyes with a reason and a notice`, async ({ page }) => {
  test.setTimeout(180_000);
  // The lift runs through the restore's four-eyes approval with the appeal as its reason, the restriction is released,
  // the page says so in the owner's words, and a notice is mailed.
  const freed = await restricted(page, 'apl');
  const freedClient = await api(freed);
  await fileAppeal(page, 'TEST: the review should clear me.');
  // The person who set the restriction cannot lift it through its appeal either: identity refuses them by name.
  expect(tool('local-test-gates.mjs', 'appeal-decide', freed.handle, 'lift', LIFT_REASON.code, '--as-restrictor')).toMatch(
    /REFUSED .* appeal lift: .*identity\.appeal_decider_restricted/,
  );
  expect(tool('local-test-gates.mjs', 'appeal-decide', freed.handle, 'lift', LIFT_REASON.code)).toMatch(/OK .* appeal lift: lifted/);
  const lifted = await readBack(freedClient);
  expect(lifted.mine.appeals).toHaveLength(1);
  expect(lifted.mine.appeals[0]).toMatchObject({ status: 'lifted', decision: { outcome: 'lifted', reason: LIFT_REASON } });
  expect(lifted.status.state).toBe('active');
  expect(lifted.status.restrictions.filter((r) => r.kind === 'trading_restricted')).toEqual([]);
  await openAccountDetails(page);
  await expect(page.getByTestId('account-status__state')).toHaveAttribute('data-state', 'active');
  const freedRow = page.getByTestId('account-appeals').getByTestId('account-appeals__appeal');
  await expect(freedRow).toHaveAttribute('data-status', 'lifted');
  await expect(freedRow).toContainText('Lifted: the restriction was removed');
  await expect(freedRow).toContainText(LIFT_REASON.text);
  await expect(freedRow).toContainText(`Next: ${LIFT_REASON.guidance}`);
  await expect.poll(() => mailedLines(freed.email, 'appeal-decided'), { timeout: 30_000 }).toHaveLength(1);
  expect(mailedLines(freed.email, 'appeal-decided')[0]).toMatch(/notice=appeal-decided outcome=lifted/);
  // A decided appeal is no longer open: there is nothing left to decide.
  expect(() => tool('local-test-gates.mjs', 'appeal-decide', freed.handle, 'uphold', UPHOLD_REASON.code)).toThrow(/has no open appeal/);
});
