// World: none
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { DEVICE_KEY, EDGE, ORIGIN, ROOT, api, fromUnits, fund, journeyState, toUnits } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { partnerBookAccounts, partnerBookMoves, partnerMainBalance, rampPartnerReport, setPartner, withPartner } from './partner.mjs';

// J-bank-02, in the running app (docs/roadmap/journeys.json): I add money to my bank balance. One test per step, titled
// "J-bank-02 #<n>", run in order on one TEST account funded with TEST 50 USDT. The stack connects no real payment partner
// (BANK_RAMP_MODE none), so from DE every way to pay names the rail it needs and a request is kept refused (#1, #2); from
// NL the stack's TEST pay-in partner answers a bank transfer with its own TEST reference and the TEST account to pay to
// (#2), which takes no money and credits nothing until the partner says it was paid.
// Balances are read through the person's own bank API and, on #2, #3, #5 and #8, compared straight against the TEST
// partner bank's own book and the TEST ramp partner's own report on loopback (partner.mjs -> venue.mjs). #6 links a bank
// account, which asks for a fresh confirmation, so it sets up an authenticator app first; every later sign-in through the
// API and in the browser then sends the next code.
// #4 asks from NL, which the stack's TEST rate stand-in prices (BANK_ONRAMP_RATES=ramp-sim; its bank-transfer price
// holds 20 seconds), and lets the price run out. #3 and #5 pay by bank from NL through the stack's TEST pay-in stand-in
// (BANK_ONRAMP_PARTNER=payin-sim, which takes no money): it answers with its own TEST payment page, where the payer
// approves and is sent back, and its signed "paid" call, made here as the partner would, is credited by the partner. They
// pay as a second TEST person, who starts with nothing and whose bank money is held at the stack's TEST partner bank
// (`testPartner.set({ custody: 'off' })`, the launch model): the partner credits the balance once, the app
// reads it back, and the ledger posts nothing for them. #7 has the partner send #3's payment back, taken out of the
// balance once, as the partner reports. The first person's 50 USDT stays as #4 to #7 read it. #8 runs on the stack's
// TEST plan, which publishes a TEST overdraft fee (a plan that allows a negative balance): the payer, whose money the TEST partner holds, pays 10 USDT more than the partner reports into a second account of theirs,
// and the partner refuses it with its own figure (`bank.partner_insufficient_funds`), and nothing moves.
const J = 'J-bank-02';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const BANK_PROFILE = JSON.parse(readFileSync(path.join(ROOT, 'tooling/profiles/test-owner-values/bank.json'), 'utf8')).values;
const ONRAMP_CATALOGUE = JSON.parse(BANK_PROFILE.BANK_ONRAMP_SIM_JSON.value);
const PAYIN_CATALOGUE = JSON.parse(BANK_PROFILE.BANK_PAYIN_SIM_JSON.value);
const INCOMING_PARTNER = 'partner:incoming-payments';
const WAYS = [
  ['bank_transfer', 'Bank transfer', 'rail.bank'],
  ['pay_by_bank', 'Pay by bank', 'rail.bank'],
  ['card', 'Card', 'rail.card'],
  ['wallet_pay', 'Wallet pay', 'rail.card'],
];
/** The rail each way to pay needs, as the sentence names it in words; the id itself is only the refusal's reference. */
const RAIL_WORDS = { 'rail.bank': 'bank payments', 'rail.card': 'card payments' };

/** Expected pay amount from the TEST rate stand-in's catalogue for one ask (exact decimal arithmetic, no float). */
function cataloguePayAmount(country, method, asset, amount) {
  const line = ONRAMP_CATALOGUE.quotes.find((q) => q.country === country && q.method === method && q.asset === asset);
  if (!line) throw new Error(`no TEST rate line for ${country} ${method} ${asset}`);
  const one = toUnits('1');
  const product = toUnits(amount) * toUnits(line.rate);
  const roundedUp = (product + one - 1n) / one;
  return { payCurrency: line.payCurrency, payAmount: fromUnits(roundedUp + toUnits(line.fee)) };
}

/** The TEST ramp partner's order counts by state and total, read straight from its loopback report. */
async function rampOrderSummary(readerId) {
  const report = await rampPartnerReport(readerId);
  const byState = Object.fromEntries(report.orders.map((o) => [o.state, o.count]));
  const total = Object.values(byState).reduce((sum, n) => sum + n, 0);
  return { report, byState, total };
}

test.describe.configure({ mode: 'default' });

function person() {
  const { who } = run.read();
  if (!who) throw new Error(`${J} #1 made no account, so this step has no one to act as`);
  return who;
}

function payer() {
  const { payer: who } = run.read();
  if (!who) throw new Error(`${J} #3 made no paying account, so this step has no one to act as`);
  return who;
}

let jobCtx;
const stackCtx = () =>
  (jobCtx ??= import('../../../../tooling/scripts/local-test-gates.mjs').then((gates) => gates.makeContext({ log: () => {} })));

/** One call of the TEST pay-in partner's signed job door, as the partner would make it: its status and its answer. */
async function partnerCall(what, body) {
  const ctx = await stackCtx();
  const raw = JSON.stringify(body);
  const res = await fetch(`${ctx.url('bank')}/internal/jobs/payin-sim/${what}`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      'content-type': 'application/json',
      ...ctx.contracts.serviceAuthHeadersForBody('local-test-stack', ctx.secrets.internal, raw),
    },
    body: raw,
    signal: AbortSignal.timeout(30_000),
  });
  return { status: res.status, answer: await res.json().catch(() => null) };
}

/** The partner says a payment was paid; anything but a 200 fails the step with the partner's answer. */
async function partnerPaid(body) {
  const { status, answer } = await partnerCall('paid', body);
  if (status !== 200) throw new Error(`payin-sim/paid refused: ${status} ${JSON.stringify(answer).slice(0, 300)}`);
  return answer;
}

const PARTNER_BANK = 'TEST partner bank';

/** The partner's own report for `who`: its figure for their main USDT balance and what it holds back of it. */
async function partnerReport(who) {
  const res = await (await api(who)).get('/api/bank/trpc/partnerHolds');
  if (res.status !== 200) throw new Error(`partnerHolds refused: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
  const report = res.body.result.data;
  expect(report, 'this person’s bank money is held at the TEST partner').toMatchObject({ held: true, label: PARTNER_BANK });
  return report;
}

/** The partner's figure for `who`'s main USDT balance, in units: none held reads 0. */
async function partnerUsdt(who) {
  const row = (await partnerReport(who)).balances.find((b) => b.assetId === 'USDT');
  return toUnits(row?.balance ?? '0');
}

/** The ledger's figures for `who`: their bank money is the partner's, so the ledger holds and posts nothing of it. */
const ledgerOf = async (who) => (await api(who)).balances();

const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The next authenticator code once #6 has set one up, keeping its step so no code is used twice; none before. */
async function codeFor() {
  const state = run.read();
  if (!state.secret) return undefined;
  const { totp } = await totpLib();
  const { code, step } = await nextCode(totp, state.secret, state.step);
  run.reset({ ...state, step });
  return code;
}

/**
 * Signs in in the browser with the password and the next authenticator code (after #6 set one up), once. Every code sent
 * is a real, unused step; a refused sign-in fails the step rather than being tried again.
 */
async function signInWithCode(page, who) {
  const totpCode = await codeFor();
  await page.goto('/login');
  if (totpCode) await page.fill('input[name=totp]', totpCode);
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  const answered = page.waitForResponse((res) => new URL(res.url()).pathname.endsWith('/auth.login'));
  await page.getByRole('button', { name: /^sign in$/i }).click();
  const res = await answered;
  if (!res.ok())
    throw new Error(`${J}: sign-in for ${who.email} refused (${res.status()}): ${JSON.stringify(await res.json().catch(() => null))}`);
  await expect(page).not.toHaveURL(/\/login/);
}

/** The person's own svc-bank API through Edge, with a session of its own (not the browser's). */
async function bank(who) {
  const totpCode = await codeFor();
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password, ...(totpCode ? { totpCode } : {}) }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${who.email} refused`);
  const userId = login.result.data.userId;
  if (!userId) throw new Error(`sign-in for ${who.email} named no user id`);
  const headers = { origin: ORIGIN, authorization: `Bearer ${token}` };
  const answer = async (res) => {
    const body = await res.json();
    if (!res.ok) return { ok: false, status: res.status, code: body?.error?.data?.intafacedCode ?? body?.error?.data?.code, body };
    return { ok: true, data: body.result.data };
  };
  return {
    userId,
    query: (procedure, input) =>
      fetch(`${EDGE}/api/bank/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`, {
        headers,
      }).then(answer),
    mutate: (procedure, input) =>
      fetch(`${EDGE}/api/bank/trpc/${procedure}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }).then(answer),
  };
}

/**
 * #8's own sign-in for `who`: the bank and identity doors on one session (a handle lookup and the step-up a payment to a
 * person asks for). `withCode: false` signs in a person with no authenticator without spending one of #6's codes.
 */
async function session(who, { withCode = true } = {}) {
  const totpCode = withCode ? await codeFor() : undefined;
  const login = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password, ...(totpCode ? { totpCode } : {}) }),
  }).then((r) => r.json());
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${who.email} refused`);
  const userId = login.result.data.userId;
  if (!userId) throw new Error(`sign-in for ${who.email} named no user id`);
  const headers = { origin: ORIGIN, authorization: `Bearer ${token}` };
  const answer = async (res) => {
    const body = await res.json();
    if (!res.ok) return { ok: false, status: res.status, code: body?.error?.data?.intafacedCode ?? body?.error?.data?.code, body };
    return { ok: true, data: body.result.data };
  };
  const doors = (service) => ({
    query: (procedure, input) =>
      fetch(`${EDGE}/api/${service}/trpc/${procedure}${input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`}`, {
        headers,
      }).then(answer),
    mutate: (procedure, input) =>
      fetch(`${EDGE}/api/${service}/trpc/${procedure}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }).then(answer),
  });
  return { userId, ...doors('bank'), identity: doors('identity') };
}

async function usdt(who) {
  const res = await (await bank(who)).query('spaces.list', { limit: 50 });
  if (!res.ok) throw new Error(`spaces.list refused: ${res.status}`);
  return res.data.find((s) => s.kind === 'primary' && s.assetId === 'USDT')?.balance;
}

/** The payer's USDT balance in units, a person with no USDT space yet holding none. */
async function usdtUnits(who) {
  return toUnits((await usdt(who)) ?? '0');
}

async function request(who, requestId) {
  const res = await (await bank(who)).query('addMoney.request', { requestId });
  if (!res.ok) throw new Error(`addMoney.request refused: ${res.status}`);
  return res.data;
}

/**
 * Ask for the ways to pay `amount` USDT from NL, and the pay-by-bank quote the bank answered the page with: the price the
 * row shows is the one the request is asked on.
 */
async function payByBankFromNL(page, amount) {
  await page.goto('/bank/ramps/new');
  await page.getByLabel('Add to').selectOption('USDT');
  await page.getByLabel('Amount').fill(amount);
  await page.getByLabel('Country you pay from').fill('NL');
  const answered = page.waitForResponse((res) => res.url().includes('/api/bank/trpc/addMoney.methods') && res.status() === 200);
  await page.getByRole('button', { name: 'See ways to pay' }).click();
  const methods = (await (await answered).json()).result.data.methods;
  const quote = methods.find((m) => m.method === 'pay_by_bank')?.quote;
  if (!quote) throw new Error(`no pay-by-bank price from NL: ${JSON.stringify(methods)}`);
  const row = page.getByTestId('method-pay_by_bank');
  await expect(row).toContainText('Sample price from a stand-in');
  await expect(row).toContainText('Sample payment page from a stand-in');
  return { quote, row };
}

/** Ask for the chosen way to pay and follow the redirect to the page the partner answered with. */
async function askAndGoToPage(page, who) {
  const confirm = await ask(page, 'pay_by_bank');
  await expect(confirm).toContainText('approve the payment, then come back here');
  const { url } = await stackCtx();
  const partnerPage = `${url('bank')}/test/payin-sim/pay/`;
  await confirm.getByRole('button', { name: 'Ask for this payment' }).click();
  await page.waitForURL((at) => at.href.startsWith(partnerPage));
  const [asked] = await requests(who);
  // The page is the one in the provider's response, kept on the request: nothing built it from an id.
  expect(asked).toMatchObject({ method: 'pay_by_bank', status: 'opened', onramp: { partnerRail: 'payin-sim' } });
  expect(page.url()).toBe(asked.onramp.hostedUrl);
  await expect(page.getByTestId('payin-sim-label')).toContainText(/^TEST\b/);
  return asked;
}

async function requests(who) {
  const res = await (await bank(who)).query('addMoney.requests', { limit: 50 });
  if (!res.ok) throw new Error(`addMoney.requests refused: ${res.status}`);
  return res.data;
}

/** Open Add money from the Ramps room and ask for the ways to pay TEST 20 USDT from DE. */
async function waysToPay(page) {
  await page.goto('/bank/ramps');
  await page.getByRole('link', { name: 'Add money' }).click();
  await expect(page).toHaveURL(/\/bank\/ramps\/new$/);
  await page.getByLabel('Add to').selectOption('USDT');
  await page.getByLabel('Amount').fill('20');
  await page.getByLabel('Country you pay from').fill('DE');
  await page.getByRole('button', { name: 'See ways to pay' }).click();
  await expect(page.getByTestId('add-money-ways')).toBeVisible();
}

async function ask(page, method) {
  await page.getByTestId(`method-${method}`).getByRole('radio').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  const confirm = page.getByTestId('add-money-confirm');
  await expect(confirm).toBeVisible();
  return confirm;
}

test(`${J} #1 presses Add money: every way to pay with its fee and delivery estimate from the quote, a blank reading "not set"`, async ({
  page,
}) => {
  const who = await signUp(page, 'jb2');
  await verify(page, who);
  expect(fund(who.email, 'USDT', '50').tx).toBeTruthy();
  run.reset({ who });

  await signIn(page, who);
  await waysToPay(page);
  for (const [method, label, rail] of WAYS) {
    const row = page.getByTestId(`method-${method}`);
    await expect(row).toContainText(label);
    // No rate source on the stack: the fee, the arrival and the pay amount are blank, never a made-up zero.
    await expect(row.getByText('not set')).toHaveCount(3);
    await expect(row).toContainText(`Needs a partner for ${RAIL_WORDS[rail]}, which are switched off in this build.`);
    // A Bank refusal no step names ends in plain words; its code stays on data-code.
    await expect(row.locator('[data-code="bank.fiat_ramp_socket"]')).toHaveCount(1);
    await expect(row).not.toContainText('bank.fiat_ramp_socket');
  }
  await expect(page.getByTestId('add-money-ways')).not.toContainText(/fee[- ]free|0 EUR/i);

  // From NL the stack's TEST rate stand-in quotes: each way it prices shows the quote's own fee, delivery estimate and pay
  // amount (a blank estimate reads "not set"), and each way it does not price stays blank with the rail it needs.
  await page.getByLabel('Country you pay from').fill('NL');
  const answered = page.waitForResponse((res) => res.url().includes('/api/bank/trpc/addMoney.methods') && res.status() === 200);
  await page.getByRole('button', { name: 'See ways to pay' }).click();
  const methods = (await (await answered).json()).result.data.methods;
  expect(methods.map((m) => m.method).sort()).toEqual(WAYS.map(([method]) => method).sort());
  const figure = (amount, currency) => new RegExp(`${amount.replace('.', '\\.')}${amount.includes('.') ? '0*' : '(\\.0+)?'} ${currency}`);
  const priced = methods.filter((m) => m.quote);
  expect(priced.length, 'the TEST rate stand-in prices at least one way to pay from NL').toBeGreaterThan(0);
  for (const [method, label, rail] of WAYS) {
    const row = page.getByTestId(`method-${method}`);
    await expect(row).toContainText(label);
    const { quote } = methods.find((m) => m.method === method);
    if (quote) {
      await expect(row).toContainText(new RegExp(`Fee: ${figure(quote.fee, quote.payCurrency).source}`));
      await expect(row).toContainText(`Arrives: ${quote.deliveryEstimate ?? 'not set'}`);
      await expect(row).toContainText(new RegExp(`You pay: ${figure(quote.payAmount, quote.payCurrency).source}`));
      await expect(row.getByText('not set')).toHaveCount(quote.deliveryEstimate === null ? 1 : 0);
    } else {
      await expect(row.getByText('not set')).toHaveCount(3);
      await expect(row).toContainText(`Needs a partner for ${RAIL_WORDS[rail]}, which are switched off in this build.`);
    }
  }
});

test(`${J} #2 picks bank transfer: the partner's reference code and the account to pay to with the ownership rule, and with no partner the rail.bank notice and the request kept`, async ({
  page,
  stepPicture,
}) => {
  const who = person();
  const { userId: ownerId } = await bank(who);
  const rampBefore = await rampOrderSummary(ownerId);
  await signIn(page, who);
  await waysToPay(page);
  const confirm = await ask(page, 'bank_transfer');
  await expect(confirm).toContainText('The account you pay from must be in your name');
  await confirm.getByRole('button', { name: 'Ask for this payment', exact: true }).click();
  const refused = page.getByTestId('add-money-refused');
  await expect(refused).toContainText('This way to pay is switched off');
  await expect(refused).toContainText('rail.bank');
  await expect(refused).toHaveAttribute('data-code', 'bank.fiat_ramp_socket');
  await expect(refused).not.toContainText('bank.fiat_ramp_socket');
  // No account number is made up when no partner gave one.
  await expect(page.locator('main')).not.toContainText(/IBAN|Payment reference/);

  const kept = await requests(who);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ method: 'bank_transfer', amount: '20', assetId: 'USDT', rail: 'rail.bank', status: 'refused' });
  // Asking again with the same request id is the same request, and nothing reached the balance or the ramp partner's book.
  const again = await (
    await bank(who)
  ).mutate('addMoney.start', {
    requestId: kept[0].requestId,
    assetId: 'USDT',
    amount: '20',
    method: 'bank_transfer',
    country: 'DE',
  });
  expect(again).toMatchObject({ ok: true, data: { requestId: kept[0].requestId, status: 'refused' } });
  expect(await requests(who)).toHaveLength(1);
  expect(await usdt(who)).toBe('50');
  const rampAfterRefusal = await rampOrderSummary(ownerId);
  expect(rampAfterRefusal.total).toBe(rampBefore.total);
  expect(rampAfterRefusal.byState.approved).toBe(rampBefore.byState.approved);
  expect(rampAfterRefusal.byState.paid).toBe(rampBefore.byState.paid);

  // From NL the stack's TEST pay-in partner opens a bank transfer: its own reference and the account to pay to.
  await page.getByLabel('Country you pay from', { exact: true }).fill('NL');
  const answered = page.waitForResponse((res) => res.url().includes('/api/bank/trpc/addMoney.methods') && res.status() === 200);
  await page.getByRole('button', { name: 'See ways to pay', exact: true }).click();
  const quote = (await (await answered).json()).result.data.methods.find((m) => m.method === 'bank_transfer')?.quote;
  expect(quote, 'the TEST rate stand-in prices a bank transfer from NL').toBeTruthy();
  const expectedPay = cataloguePayAmount('NL', 'bank_transfer', 'USDT', '20');
  expect(quote).toMatchObject({ payAmount: expectedPay.payAmount, payCurrency: expectedPay.payCurrency });
  await expect(page.getByTestId('method-bank_transfer')).toContainText('Sample bank details from a stand-in');
  const withPartnerConfirm = await ask(page, 'bank_transfer');
  await expect(withPartnerConfirm).toContainText('The account you pay from must be in your name');
  await withPartnerConfirm.getByRole('button', { name: 'Ask for this payment', exact: true }).click();
  const opened = page.getByTestId('add-money-opened');
  await expect(opened).toBeVisible();
  const [asked, refusedFirst] = await requests(who);
  expect(refusedFirst).toMatchObject({ requestId: kept[0].requestId, status: 'refused' });
  expect(asked).toMatchObject({
    method: 'bank_transfer',
    country: 'NL',
    status: 'opened',
    onramp: { partnerRail: 'payin-sim', hostedUrl: null, payAmount: expectedPay.payAmount, payCurrency: expectedPay.payCurrency },
  });
  const { reference, accountName, accountRef } = asked.onramp.bankInstructions;
  // The partner's own reference for this payment, and its TEST account from the pay-in partner's catalogue: nothing made up.
  expect(reference).toMatch(/^TEST-[0-9A-F]{12}$/);
  expect(reference).toBe(`TEST-${asked.onramp.onrampId.replace(/-/g, '').slice(0, 12).toUpperCase()}`);
  expect(accountName).toMatch(/^TEST\b/);
  expect(accountName).toBe(PAYIN_CATALOGUE.bankTransfer.accountName);
  expect(accountRef).toMatch(/^[A-Z]{2}\d{2}[A-Z0-9]+$/);
  expect(accountRef).toBe(PAYIN_CATALOGUE.bankTransfer.accountRef);
  const facts = opened.locator('dl');
  await expect(facts).toContainText(`Payment reference${reference}`);
  await expect(facts).toContainText(`Account name${accountName}`);
  await expect(facts).toContainText(`Account${accountRef}`);
  await expect(facts).toContainText(new RegExp(`You pay${expectedPay.payAmount.replace('.', '\\.')}(\\.0+)? EUR`));
  // The ownership rule stays with the details: the payer's name must match.
  await expect(opened.getByTestId('add-money-ownership')).toHaveText(
    'The account you pay from must be in your name. A payment from someone else is sent back.',
  );
  // The TEST ramp partner's own book on loopback opened this one order and paid nothing; nothing is credited yet.
  const rampAfterOpen = await rampOrderSummary(ownerId);
  expect(rampAfterOpen.total - rampBefore.total).toBe(1);
  expect(rampAfterOpen.byState.approved).toBe(rampBefore.byState.approved);
  expect(rampAfterOpen.byState.paid).toBe(rampBefore.byState.paid);
  expect(rampAfterOpen.byState.opened + rampAfterOpen.byState.expired - (rampBefore.byState.opened + rampBefore.byState.expired)).toBe(1);
  // Asking for the details is not paying: nothing is credited and the request list holds both, the refusal kept.
  expect(await usdt(who)).toBe('50');
  expect(await requests(who)).toHaveLength(2);
  await stepPicture();
});

test(`${J} #3 picks pay by bank: sent to the provider's page its response named, back here pending, then credited once`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const who = await signUp(page, 'jb2pay');
  await verify(page, who);
  // TEST setup: the payer's bank money is held at the TEST partner bank (launch money model), for #3 to #8.
  await setPartner(who, { custody: 'off' });
  const payerBank = await bank(who);
  const payerId = payerBank.userId;
  run.reset({ ...run.read(), payer: who, payerId });
  const ledgerStart = await ledgerOf(who);
  // The payer starts with nothing: a new account holds no currency, so they add USDT to it first (as on the Bank Overview).
  expect((await payerBank.mutate('currencies.add', { assetId: 'USDT' })).ok).toBe(true);
  await signIn(page, who);
  const before = await usdtUnits(who);
  expect(before).toBe(0n);
  expect(await partnerUsdt(who)).toBe(0n);
  // Read straight from the TEST partner bank's own book and the TEST ramp partner's own report on loopback.
  expect(await partnerMainBalance(payerId, 'USDT')).toBe('0');
  expect(await partnerBookMoves(payerId)).toEqual([]);
  const rampBefore = await rampOrderSummary(payerId);

  const { quote, row } = await payByBankFromNL(page, '20');
  const expectedPay = cataloguePayAmount('NL', 'pay_by_bank', 'USDT', '20');
  expect(quote).toMatchObject({ payAmount: expectedPay.payAmount, payCurrency: expectedPay.payCurrency });
  // The stand-in's TEST price: 20 USDT at a TEST rate of 2 EUR plus a TEST fee of 1 EUR.
  await expect(row).toContainText(/You pay: 41(\.0+)? EUR/);
  await expect(row.getByTestId('method-receive')).toHaveText('You receive: 20 USDT');
  const asked = await askAndGoToPage(page, who);
  expect(asked.onramp.quoteId).toBe(quote.quoteId);
  await expect(page.getByTestId('payin-sim-amount')).toHaveText(`Pay ${quote.payAmount} EUR to add 20 USDT`);
  expect(await usdtUnits(who)).toBe(before);
  const rampOpened = await rampOrderSummary(payerId);
  expect(rampOpened.total - rampBefore.total).toBe(1);
  expect(rampOpened.byState.approved).toBe(rampBefore.byState.approved);
  expect(rampOpened.byState.paid).toBe(rampBefore.byState.paid);
  expect(await partnerMainBalance(payerId, 'USDT')).toBe('0');
  expect(await partnerBookMoves(payerId)).toEqual([]);

  // The payer approves on the provider's page and is sent back here, to this request.
  await page.getByRole('button', { name: 'Approve payment', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/bank/ramps/new?request=${asked.requestId}`);
  const tracker = page.getByTestId('add-money-tracker');
  await expect(tracker).toHaveAttribute('data-status', 'pending');
  await expect(tracker).toContainText('Pending: you approved it, the money is on its way');
  await expect(tracker.locator('[data-step=credited]')).toHaveAttribute('data-state', 'todo');
  await expect(page.getByTestId('tracker-credited')).toHaveCount(0);
  // Pending adds nothing at the bank or on the partner's own book; the ramp partner notes the approval.
  expect(await request(who, asked.requestId)).toMatchObject({ status: 'pending', creditedAt: null, creditedAmount: null });
  expect(await usdtUnits(who)).toBe(before);
  const rampPending = await rampOrderSummary(payerId);
  expect(rampPending.total - rampBefore.total).toBe(1);
  expect(rampPending.byState.approved - rampBefore.byState.approved).toBe(1);
  expect(rampPending.byState.paid).toBe(rampBefore.byState.paid);
  expect(await partnerMainBalance(payerId, 'USDT')).toBe('0');
  expect(await partnerBookMoves(payerId)).toEqual([]);

  // The provider says the money arrived: the page, still open, turns to credited on its own.
  const paid = await partnerPaid({ requestId: asked.requestId, paidAmount: quote.payAmount, payCurrency: 'EUR' });
  expect(paid).toMatchObject({ requestId: asked.requestId, status: 'credited', creditedAmount: '20', creditedBy: 'partner' });
  await expect(tracker).toHaveAttribute('data-status', 'credited');
  await expect(tracker.locator('[data-step=credited]')).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('tracker-credited')).toHaveText('Credited: 20 USDT');
  expect(await usdtUnits(who)).toBe(before + toUnits('20'));
  const rampPaid = await rampOrderSummary(payerId);
  expect(rampPaid.total - rampBefore.total).toBe(1);
  expect(rampPaid.byState.approved).toBe(rampBefore.byState.approved);
  expect(rampPaid.byState.paid - rampBefore.byState.paid).toBe(1);
  expect(await partnerMainBalance(payerId, 'USDT')).toBe('20');
  const movesAfterPaid = await partnerBookMoves(payerId);
  expect(movesAfterPaid).toHaveLength(1);
  expect(movesAfterPaid[0]).toMatchObject({
    key: `pay-in:purchase:${payerId}|deposit:payin-sim:add-money:${asked.requestId}`,
    from: { owner: INCOMING_PARTNER, assetId: 'USDT', spaceId: null },
    to: { owner: payerId, assetId: 'USDT', spaceId: null },
    amount: '20',
  });

  // Once: the provider saying paid again is the same credit, and nothing more is added on the partner's own book.
  const again = await partnerPaid({ requestId: asked.requestId, paidAmount: quote.payAmount, payCurrency: 'EUR' });
  expect(again).toEqual(paid);
  await page.reload();
  await expect(tracker).toHaveAttribute('data-status', 'credited');
  await expect(page.getByTestId('tracker-credited')).toHaveText('Credited: 20 USDT');
  expect(await usdtUnits(who)).toBe(before + toUnits('20'));
  const kept = await requests(who);
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ requestId: asked.requestId, status: 'credited', creditedAmount: '20' });
  // Credited by the partner: its own book holds 20 USDT with one pay-in move, the app reads the same back, and the ledger posted nothing.
  expect(await partnerMainBalance(payerId, 'USDT')).toBe('20');
  expect(await partnerBookMoves(payerId)).toEqual(movesAfterPaid);
  expect((await rampOrderSummary(payerId)).byState.paid - rampBefore.byState.paid).toBe(1);
  expect(await partnerUsdt(who)).toBe(toUnits('20'));
  expect(await ledgerOf(who)).toEqual(ledgerStart);
  await stepPicture();
});

test(`${J} #4 accepts a price after it ran out: refused as expired, nothing kept, charged or added`, async ({ page }) => {
  test.setTimeout(120_000);
  const who = person();
  await signIn(page, who);
  await page.goto('/bank/ramps/new');
  await page.getByLabel('Add to').selectOption('USDT');
  await page.getByLabel('Amount').fill('20');
  await page.getByLabel('Country you pay from').fill('NL');
  await page.getByRole('button', { name: 'See ways to pay' }).click();
  const row = page.getByTestId('method-bank_transfer');
  // The stand-in's TEST price: 20 USDT at a TEST rate of 2 EUR plus a TEST fee of 1 EUR, labelled as a stand-in.
  await expect(row).toContainText('Sample price from a stand-in');
  await expect(row).toContainText(/You pay: 41(\.0+)? EUR/);
  await expect(row).toContainText(/Fee: 1(\.0+)? EUR/);
  await expect(row).toContainText('Price holds until');
  const holds = (await row.innerText()).match(/Price holds until: (.+)/)?.[1];
  // Every way it does not list stays refused by name: wallet pay, which it does not price from NL.
  const walletPay = page.getByTestId('method-wallet_pay');
  await expect(walletPay).toContainText('Needs a partner for card payments, which are switched off in this build.');
  await expect(walletPay.locator('[data-code="bank.fiat_ramp_socket"]')).toHaveCount(1);
  const confirm = await ask(page, 'bank_transfer');
  // The person stays on the review past the 20 seconds the TEST price holds, then asks.
  await page.waitForTimeout(21_000);
  await confirm.getByRole('button', { name: 'Ask for this payment' }).click();
  const refused = page.getByTestId('add-money-refused');
  await expect(refused).toContainText('The price ran out');
  await expect(refused).toContainText('nothing was asked for, kept or charged');
  await expect(refused).toContainText('bank.onramp_quote_expired');
  expect((await requests(who)).map((r) => r.method)).toEqual(['bank_transfer', 'bank_transfer']);
  expect(await usdt(who)).toBe('50');
  // Asking for the ways to pay again gives a fresh price, never the one that ran out.
  await page.getByRole('button', { name: 'See ways to pay' }).click();
  await expect(row).toContainText('Sample price from a stand-in');
  await expect(row).not.toContainText(`Price holds until: ${holds}`);

  // The partner's own word that its quote expired (the TEST ramp switched to expire every quote it gave): a price still
  // inside its own time is refused as expired when accepted, and nothing is asked for, kept or charged.
  await withPartner(who, { rampQuote: 'expired' }, async () => {
    await page.reload();
    await page.getByLabel('Add to').selectOption('USDT');
    await page.getByLabel('Amount').fill('20');
    await page.getByLabel('Country you pay from').fill('NL');
    await page.getByRole('button', { name: 'See ways to pay' }).click();
    await expect(row).toContainText('Price holds until');
    const fresh = await ask(page, 'bank_transfer');
    await fresh.getByRole('button', { name: 'Ask for this payment' }).click();
    await expect(refused).toContainText('The price ran out');
    await expect(refused).toContainText('bank.onramp_quote_expired');
    expect((await requests(who)).map((r) => r.method)).toEqual(['bank_transfer', 'bank_transfer']);
    expect(await usdt(who)).toBe('50');
  });
});

test(`${J} #5 pays and watches the order: the tracker from created to credited, and the amount is the quote's receive amount exactly`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(180_000);
  const who = payer();
  const payerId = run.read().payerId ?? (await bank(who)).userId;
  await signIn(page, who);
  const before = await usdtUnits(who);
  const partnerBefore = await partnerUsdt(who);
  expect(partnerBefore).toBe(before);
  const bookBefore = await partnerMainBalance(payerId, 'USDT');
  expect(toUnits(bookBefore)).toBe(before);
  const movesBefore = await partnerBookMoves(payerId);
  const rampBefore = await rampOrderSummary(payerId);
  const ledgerStart = await ledgerOf(who);

  // An amount with decimals, so "exactly" has something to lose: the quote's receive amount is the bank's own string.
  const { quote, row } = await payByBankFromNL(page, '12.345678');
  const expectedPay = cataloguePayAmount('NL', 'pay_by_bank', 'USDT', '12.345678');
  expect(quote).toMatchObject({
    assetId: 'USDT',
    amount: '12.345678',
    payCurrency: expectedPay.payCurrency,
    payAmount: expectedPay.payAmount,
  });
  await expect(row.getByTestId('method-receive')).toHaveText(`You receive: ${quote.amount} USDT`);
  const asked = await askAndGoToPage(page, who);
  expect(asked.onramp).toMatchObject({ quoteId: quote.quoteId, amount: quote.amount, payAmount: expectedPay.payAmount });
  await expect(page.getByTestId('payin-sim-amount')).toHaveText(`Pay ${quote.payAmount} EUR to add ${quote.amount} USDT`);
  await page.getByRole('button', { name: 'Approve payment', exact: true }).click();
  await page.waitForURL(`${ORIGIN}/bank/ramps/new?request=${asked.requestId}`);

  // The tracker: created, sent to the payment page and pending, each with when; credited still waiting.
  const tracker = page.getByTestId('add-money-tracker');
  const steps = tracker.getByTestId('tracker-step');
  await expect(tracker).toHaveAttribute('data-status', 'pending');
  await expect(steps).toHaveCount(4);
  const names = ['Created', 'Sent to the payment page', 'Pending', 'Credited'];
  for (const [n, name] of names.entries()) await expect(steps.nth(n)).toContainText(name);
  for (const n of [0, 1, 2]) {
    await expect(steps.nth(n)).toHaveAttribute('data-state', 'done');
    await expect(steps.nth(n)).not.toContainText('Waiting');
  }
  await expect(steps.nth(3)).toHaveAttribute('data-state', 'todo');
  await expect(steps.nth(3)).toContainText('Waiting');
  await expect(page.getByTestId('tracker-receive')).toHaveText(`You receive: ${quote.amount} USDT`);
  const rampPending = await rampOrderSummary(payerId);
  expect(rampPending.total - rampBefore.total).toBe(1);
  expect(rampPending.byState.approved - rampBefore.byState.approved).toBe(1);
  expect(rampPending.byState.paid).toBe(rampBefore.byState.paid);
  expect(await partnerMainBalance(payerId, 'USDT')).toBe(bookBefore);
  expect(await partnerBookMoves(payerId)).toEqual(movesBefore);

  // A "paid" for any other amount than the payment opened credits nothing, at the bank or on the partner's own book.
  const short = fromUnits(toUnits(quote.payAmount) - 1n);
  const wrong = await partnerCall('paid', { requestId: asked.requestId, paidAmount: short, payCurrency: 'EUR' });
  expect(wrong).toMatchObject({ status: 400, answer: { code: 'bank.onramp_paid_mismatch' } });
  expect(await usdtUnits(who)).toBe(before);
  expect(await partnerMainBalance(payerId, 'USDT')).toBe(bookBefore);
  expect(await partnerBookMoves(payerId)).toEqual(movesBefore);
  expect((await rampOrderSummary(payerId)).byState.paid).toBe(rampBefore.byState.paid);

  // Paid: the tracker reaches credited on its own, with the quote's receive amount exactly.
  await partnerPaid({ requestId: asked.requestId, paidAmount: quote.payAmount, payCurrency: 'EUR' });
  await expect(tracker).toHaveAttribute('data-status', 'credited');
  for (const n of [0, 1, 2, 3]) {
    await expect(steps.nth(n)).toHaveAttribute('data-state', 'done');
    await expect(steps.nth(n)).not.toContainText('Waiting');
  }
  await expect(tracker).toContainText('Credited');
  await expect(page.getByTestId('tracker-credited')).toHaveText(`Credited: ${quote.amount} USDT`);
  const done = await request(who, asked.requestId);
  expect(done.creditedAmount).toBe(quote.amount);
  // Each step happened after the one before it.
  const at = [done.createdAt, done.openedAt, done.pendingAt, done.creditedAt].map((t) => Date.parse(t));
  expect(at.every((t, n) => Number.isFinite(t) && (n === 0 || t >= at[n - 1]))).toBe(true);
  // The balance moved by the receive amount, to the last unit, on the partner's own book; the ramp partner notes it paid; the ledger posted nothing.
  expect(done.creditedBy).toBe('partner');
  const rampPaid = await rampOrderSummary(payerId);
  expect(rampPaid.total - rampBefore.total).toBe(1);
  expect(rampPaid.byState.approved).toBe(rampBefore.byState.approved);
  expect(rampPaid.byState.paid - rampBefore.byState.paid).toBe(1);
  const bookAfter = await partnerMainBalance(payerId, 'USDT');
  expect(toUnits(bookAfter) - toUnits(bookBefore)).toBe(toUnits(quote.amount));
  const newMoves = (await partnerBookMoves(payerId)).slice(movesBefore.length);
  expect(newMoves).toHaveLength(1);
  expect(newMoves[0]).toMatchObject({
    key: `pay-in:purchase:${payerId}|deposit:payin-sim:add-money:${asked.requestId}`,
    from: { owner: INCOMING_PARTNER, assetId: 'USDT', spaceId: null },
    to: { owner: payerId, assetId: 'USDT', spaceId: null },
    amount: quote.amount,
  });
  expect((await partnerUsdt(who)) - partnerBefore).toBe(toUnits(quote.amount));
  expect((await usdtUnits(who)) - before).toBe(toUnits(quote.amount));
  expect(await usdtUnits(who)).toBe(toUnits(bookAfter));
  expect(await ledgerOf(who)).toEqual(ledgerStart);
  // The request list says the same.
  const listed = page.getByTestId('add-money-request').first();
  await expect(listed).toContainText('Pay by bank');
  await expect(listed).toContainText(`${quote.amount} USDT`);
  await expect(listed).toContainText('Credited');
  await stepPicture();
});

test(`${J} #6 links an external bank account: listed unverified with rail.bank, and cashing out to it is refused`, async ({ page }) => {
  test.setTimeout(180_000);
  const who = person();
  await signIn(page, who);
  // Linking changes where money can be paid out, so it asks for a fresh confirmation: set up an authenticator first.
  const { totp } = await totpLib();
  const { secret, step } = await addAuthenticator(page, totp);
  run.reset({ ...run.read(), secret, step });

  await page.goto('/bank/ramps');
  await page.getByRole('link', { name: 'Linked bank accounts' }).click();
  await expect(page).toHaveURL(/\/bank\/ramps\/accounts$/);
  await expect(page.getByRole('heading', { name: 'Linked bank accounts', level: 1 })).toBeVisible();
  await expect(page.getByText('You have no linked bank account.')).toBeVisible();

  const form = page.getByRole('form', { name: 'Link a bank account' });
  await form.getByLabel('Name for this account').fill('TEST salary account');
  await form.getByLabel('Account holder').fill('TEST Holder');
  // A changed check digit is refused at the field, before any code is asked for.
  await form.getByLabel('IBAN', { exact: true }).fill('GB82 WEST 1234 5698 7654 33');
  await form.getByRole('button', { name: 'Link account' }).click();
  await expect(form).toContainText('This IBAN does not pass its check digits');
  await expect(page.getByRole('dialog', { name: 'Confirm it’s you' })).toHaveCount(0);

  // TEST: the standard example IBAN, not a customer's account.
  await form.getByLabel('IBAN', { exact: true }).fill('GB82 WEST 1234 5698 7654 32');
  await form.getByRole('button', { name: 'Link account' }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await expect(dialog).toBeVisible();
  const next = await nextCode(totp, secret, step);
  run.reset({ ...run.read(), step: next.step });
  await dialog.getByLabel('Authenticator code or recovery code').fill(next.code);
  await dialog.getByRole('button', { name: 'Confirm' }).click();
  await expect(form).toContainText('Linked TEST salary account. It is unverified.');

  const row = page.getByTestId('linked-accounts').locator('tbody tr');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('TEST salary account');
  await expect(row).toContainText('GB82 •••• 5432');
  await expect(row).toContainText('Unverified');
  await expect(row).toContainText('No. Only a banking partner can verify it, and rail.bank is switched off in this build.');
  await expect(row.locator('[data-code="bank.linked_account_unverified"]')).toHaveCount(1);
  await expect(row).not.toContainText('bank.linked_account_unverified');
  await expect(page.getByTestId('linked-accounts')).not.toContainText('WEST1234');

  // The bank says the same, and a session without the fresh confirmation cannot link one.
  const api = await bank(who);
  const listed = await api.query('linkedAccounts.list', undefined);
  expect(listed.ok && listed.data.accounts).toEqual([
    expect.objectContaining({
      state: 'unverified',
      usable: false,
      blocker: 'bank.linked_account_unverified',
      verificationRail: 'rail.bank',
    }),
  ]);
  const plain = await api.mutate('linkedAccounts.link', { label: 'TEST other', holderName: 'TEST Holder', iban: 'DE89370400440532013000' });
  expect(plain).toMatchObject({ ok: false, status: 403 });
  expect((await api.query('linkedAccounts.list', undefined)).data.accounts).toHaveLength(1);
  expect(await usdt(who)).toBe('50');

  // It cannot be used: cashing out to it, with the fresh confirmation given, is refused for being unverified, and nothing
  // leaves the balance.
  await page.goto('/bank/ramps');
  await page.getByRole('link', { name: 'Cash out to a bank account' }).click();
  await expect(page).toHaveURL(/\/bank\/ramps\/cash-out$/);
  await page.getByLabel('Currency to cash out').selectOption('USDT');
  await page.getByLabel('Amount').fill('20');
  await page.getByLabel('Bank account to pay into').selectOption({ label: 'TEST salary account (GB82 •••• 5432)' });
  await page.getByRole('button', { name: 'See what you get' }).click();
  const blocker = page.getByTestId('cash-out-blocker');
  await expect(blocker).toContainText('This account is unverified.');
  await expect(blocker.locator('[data-code="bank.linked_account_unverified"]')).toHaveCount(1);
  await expect(blocker).not.toContainText('bank.linked_account_unverified');
  await page.getByRole('button', { name: 'Cash out', exact: true }).click();
  const confirmUse = page.getByRole('dialog', { name: 'Confirm it’s you' });
  await expect(confirmUse).toBeVisible();
  const useCode = await nextCode(totp, secret, run.read().step);
  run.reset({ ...run.read(), step: useCode.step });
  await confirmUse.getByLabel('Authenticator code or recovery code').fill(useCode.code);
  await confirmUse.getByRole('button', { name: 'Confirm' }).click();
  const kept = page.getByTestId('cash-out-kept');
  await expect(kept).toContainText('This cash-out was not sent');
  await expect(kept).toContainText('Nothing left your balance.');
  await expect(kept.locator('[data-code="bank.linked_account_unverified"]').first()).toBeAttached();
  await expect(kept).not.toContainText('bank.linked_account_unverified');
  const used = await (await bank(who)).query('cashOut.requests', { limit: 10 });
  expect(used.ok && used.data).toEqual([
    expect.objectContaining({ amount: '20', assetId: 'USDT', status: 'refused', refusalCode: 'bank.linked_account_unverified' }),
  ]);
  expect(await usdt(who)).toBe('50');
});

test(`${J} #7 reads incoming payments: when each arrived, that it is available, and returns and refusals in plain words, with a returned payment taken out once`, async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const who = person();
  await signInWithCode(page, who);
  await page.goto('/bank/ramps/new');
  const incoming = page.getByTestId('incoming-payments');
  // The TEST funding is the one payment that came in; the refused requests added nothing, so they are not here.
  const lines = incoming.getByTestId('incoming-line');
  await expect(lines).toHaveCount(1);
  await expect(lines.first()).toContainText('Welcome funds');
  await expect(lines.first()).toContainText('50 USDT');
  await expect(lines.first()).toContainText(/Arrived .+\. Available to use since then\./);
  const rules = page.getByTestId('incoming-rules');
  await expect(rules).toContainText('When: each way to pay shows when its money arrives');
  await expect(rules).toContainText('Available: money shown here is already in your balance.');
  await expect(rules).toContainText('Returned: if a payment is sent back, it is taken out of your balance once');
  await expect(rules).toContainText('Refused: a refused request to add money adds nothing.');
  // The refusal itself stays listed with its reason (and #2's bank transfer, opened, beside it), and the balance is still 50.
  await expect(page.getByTestId('add-money-request')).toHaveCount(2);
  const refusedRow = page.getByTestId('add-money-request').filter({ has: page.locator('[data-code="bank.fiat_ramp_socket"]') });
  await expect(refusedRow).toHaveCount(1);
  await expect(refusedRow).toHaveAttribute('data-status', 'refused');

  const api = await bank(who);
  const page1 = await api.query('activity.list', { limit: 20, direction: 'in', kind: ['deposit', 'welcome_funds', 'transfer_in'] });
  expect(page1.ok && page1.data.items).toEqual([expect.objectContaining({ kind: 'welcome_funds', amount: '50', asset: 'USDT' })]);
  expect(await usdt(who)).toBe('50');

  // A returned payment: the partner sends #3's 20 USDT pay-in back (as when the payer's name did not match), and says so.
  const paying = payer();
  // The payer has no authenticator: their own session, without spending one of #6's codes.
  const theirApi = await session(paying, { withCode: false });
  const theirUsdt = async () =>
    toUnits(
      (await theirApi.query('spaces.list', { limit: 50 })).data.find((s) => s.kind === 'primary' && s.assetId === 'USDT')?.balance ?? '0',
    );
  const listedRequests = await theirApi.query('addMoney.requests', { limit: 50 });
  const sentBack = listedRequests.data.find((r) => r.method === 'pay_by_bank' && r.amount === '20');
  expect(sentBack).toMatchObject({ status: 'credited', creditedBy: 'partner' });
  const before = await theirUsdt();
  const partnerBefore = await partnerUsdt(paying);
  const ledgerStart = await ledgerOf(paying);
  const returned = await partnerCall('returned', { requestId: sentBack.requestId });
  expect(returned.status, JSON.stringify(returned.answer).slice(0, 300)).toBe(200);
  expect(returned.answer).toMatchObject({ requestId: sentBack.requestId, status: 'returned', creditedAmount: '20', creditedBy: 'partner' });
  expect(returned.answer.returnedAt).toBeTruthy();
  // Once: the partner saying it again takes nothing more.
  const again = await partnerCall('returned', { requestId: sentBack.requestId });
  expect(again).toEqual(returned);
  expect((await partnerUsdt(paying)) - partnerBefore).toBe(-toUnits('20'));
  expect((await theirUsdt()) - before).toBe(-toUnits('20'));
  expect(await ledgerOf(paying)).toEqual(ledgerStart);

  // The payer reads it: the request says returned, with when, and its Activity shows the 20 USDT going back, once.
  const context = await browser.newContext({ baseURL: ORIGIN });
  try {
    const theirs = await context.newPage();
    await signIn(theirs, paying);
    await theirs.goto(`/bank/ramps/new?request=${sentBack.requestId}`);
    const tracker = theirs.getByTestId('add-money-tracker');
    await expect(tracker).toHaveAttribute('data-status', 'returned');
    await expect(tracker).toContainText('Returned by the partner');
    await expect(theirs.getByTestId('tracker-returned')).toHaveText(
      /^Returned: 20 USDT was sent back and taken out of your balance once, as the partner reported, .+\.$/,
    );
    const listed = theirs.locator(`[data-testid="add-money-request"][data-status="returned"]`);
    await expect(listed).toHaveCount(1);
    await expect(listed).toContainText('Returned by the partner');
    await expect(theirs.getByTestId('incoming-rules')).toContainText('It is never taken twice.');
    const out = await theirApi.query('activity.list', { limit: 20, direction: 'out', kind: ['deposit'] });
    expect(out.ok && out.data.items).toEqual([expect.objectContaining({ kind: 'deposit', direction: 'out', amount: '20', asset: 'USDT' })]);
  } finally {
    await context.close();
  }
});

test(`${J} #8 pays more than the bank holds on a plan that allows a negative balance: the partner holding the money refuses it, and nothing moves`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(300_000);
  // The payer's bank money is held at the stack's TEST partner bank since #3 (`custody: 'off'`, the launch money model),
  // so the partner, not the ledger, is the bank that holds it and the one that says yes or no to a payment from it.
  const who = payer();
  const api = await session(who, { withCode: false });
  const payerId = api.userId;
  const spaceOf = async (id) => (await api.query('spaces.list', { limit: 50 })).data.find((s) => s.id === id);

  // The plan allows a negative balance: the owner's TEST terms publish an overdraft fee.
  const terms = await api.query('accounts.features', undefined);
  expect(terms).toMatchObject({ ok: true, data: { tier: 'TEST base tier', overdraftFee: '1' } });

  // What the partner's own book holds for the payer, read straight on loopback; the bank API and the app show the same figure.
  const bookHeldStr = await partnerMainBalance(payerId, 'USDT');
  const held = toUnits(bookHeldStr);
  expect(await partnerUsdt(who)).toBe(held);
  const main = (await api.query('spaces.list', { limit: 50 })).data.find((s) => s.kind === 'primary' && s.assetId === 'USDT');
  expect(toUnits(main.balance)).toBe(held);
  // A second USDT account of the payer's, at the same partner, to pay into.
  const opened = await api.mutate('spaces.create', { assetId: 'USDT', name: 'TEST over the balance' });
  expect(opened.ok, JSON.stringify(opened.body ?? '').slice(0, 300)).toBe(true);
  const pot = opened.data.id;
  expect((await spaceOf(pot)).balance).toBe('0');
  const movesBefore = await partnerBookMoves(payerId);
  const accountsBefore = await partnerBookAccounts(payerId);
  expect(accountsBefore.find((a) => a.asset === 'USDT' && a.spaceId === null)?.amount).toBe(bookHeldStr);
  expect(accountsBefore.find((a) => a.asset === 'USDT' && a.spaceId === pot)?.amount ?? '0').toBe('0');
  const ledgerStart = await ledgerOf(who);
  const asked = fromUnits(held + toUnits('10'));

  // In the app: paying 10 USDT more than the partner holds is first refused at the review, with the partner's figure.
  await signIn(page, who);
  await page.goto('/bank/transfers');
  const sent = [];
  page.on('request', (req) => req.method() === 'POST' && /\/api\/bank\/trpc\/transfers\./.test(req.url()) && sent.push(req.url()));
  await page.getByLabel('From your space', { exact: true }).selectOption(main.id);
  await page.getByRole('combobox', { name: 'Destination', exact: true }).selectOption({ label: 'One of my accounts' });
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'To which of your accounts', exact: true }).selectOption(pot);
  await dialog.getByLabel(/Amount \(USDT\)/).fill(asked);
  await dialog.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(dialog).toContainText(`This is 10 USDT more than this space holds (${fromUnits(held)} USDT).`);
  expect(sent).toEqual([]);

  // Now confirm a 10 USDT transfer in the browser: it passes the local review (10 <= 12.345678) and reaches the partner
  // holding the money, which holds back the purchase until its release time so 0 can move now, and refuses it on screen
  // (`bank.partner_insufficient_funds`) with its own live figure.
  const overLive = '10';
  const partnerBrowserSays = `The partner holds back ${bookHeldStr} USDT of a purchase until its release time, so 0 can move now, less than ${overLive}. Nothing was moved.`;
  await dialog.getByLabel(/Amount \(USDT\)/).fill(overLive);
  await dialog.getByRole('button', { name: 'Review', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  const failure = dialog.getByTestId('failure');
  await expect(failure).toBeVisible();
  await expect(failure).toContainText(partnerBrowserSays);
  await expect(dialog).not.toContainText('This request may have completed');
  expect(sent).toHaveLength(1);
  await stepPicture();

  // Nothing moved on the partner's own book from the refused browser payment.
  expect(await partnerMainBalance(payerId, 'USDT')).toBe(bookHeldStr);
  expect(await partnerBookMoves(payerId)).toEqual(movesBefore);
  expect(await partnerBookAccounts(payerId)).toEqual(accountsBefore);

  // The same payment for 10 USDT more than the partner holds, sent directly to the bank, reaches the partner, and the
  // partner refuses it with its own figure every time: never a second attempt that lands.
  const transferId = `jb2-8-over-${who.handle}`;
  const pay = () => api.mutate('transfers.create', { transferId, fromSpaceId: main.id, toSpaceId: pot, amount: asked });
  const partnerSays = `The partner reports ${fromUnits(held)} USDT in this account, less than ${asked}. Nothing was moved.`;
  const refused = await pay();
  expect(refused, JSON.stringify(refused.body ?? refused).slice(0, 600)).toMatchObject({ ok: false, status: 409 });
  expect(refused.body?.error?.data?.cause?.code).toBe('bank.partner_insufficient_funds');
  expect(refused.body?.error?.message).toBe(partnerSays);
  // Asking again is refused the same way: never a second attempt that lands.
  const again = await pay();
  expect(again).toMatchObject({ ok: false, status: 409 });
  expect(again.body?.error?.data?.cause?.code).toBe('bank.partner_insufficient_funds');
  expect(again.body?.error?.message).toBe(partnerSays);

  // Nothing moved: the partner's own book still holds the same for the payer with no new moves and never went below zero,
  // the other account got nothing, and the ledger posted nothing.
  expect(await partnerMainBalance(payerId, 'USDT')).toBe(bookHeldStr);
  expect(await partnerBookMoves(payerId)).toEqual(movesBefore);
  expect(await partnerBookAccounts(payerId)).toEqual(accountsBefore);
  expect(await partnerUsdt(who)).toBe(held);
  expect(toUnits((await spaceOf(main.id)).balance)).toBe(held);
  expect((await spaceOf(pot)).balance).toBe('0');
  expect(await ledgerOf(who)).toEqual(ledgerStart);
});
