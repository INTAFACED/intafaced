// World: stack
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import { keccak256, toBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import {
  DEVICE_KEY,
  EDGE,
  ORIGIN,
  ROOT,
  actedAs,
  api as ledgerApi,
  journeyState,
  json,
  signOutBrowser,
  signUpInBrowser,
} from './stack.mjs';
import { verify } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { STACK_PORTS } from '../../../../tooling/scripts/local-test-facts.mjs';
import { sameDecimal, venueBalance, venueRecord } from './venue.mjs';

// J-bank-21, in the running app (docs/roadmap/journeys.json): I pay my team and contractors in bulk. Tests titled
// "J-bank-21 #<n>" prove a step.
//
// Starts: a business admin (the business's owner), signed up as a business and verified, in Business mode on a business
// bank account whose money is the TEST partner bank's (`custody: 'off'`), with TEST 1000 USDT paid into the business's
// own partner account (`testPartner.fundBusiness`): the partner's figure and no ledger post. The business's threshold is
// TEST 500 USDT. An approver (the built-in checker role) is on the team. The owner and the approver each set up an
// authenticator app once a run: confirming a run and paying a batch ask a fresh step-up, and each sign-in
// after that sends the next unused code. The business's own wallet is a TEST key made
// for this file (public, holding nothing anywhere), connected by its signature before the steps start.
//
// Each step opens a business of its own. A bulk run is one instruction to the partner under
// `bank.business.bulk-pay:<run id>`; a contractor batch is one under `bank.business.contractor-batch:<batch id>`; a crypto
// payroll run is signed by the business's own wallet, under `bank.business.crypto-payroll:<payroll>:<month>`. The
// ledger posts nothing, which every step checks on the owner's ledger figures.
const J = 'J-bank-21';
const RUN = Date.now().toString(36);
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const PARTNER_BANK = 'TEST partner bank';
const FUNDED = '1000';
const THRESHOLD = '500';
const IBANS = ['DE89370400440532013000', 'GB82WEST12345698765432', 'NL91ABNA0417164300'];
/** The business's own TEST wallet and someone else's, from public seeds: they hold nothing anywhere. */
const BUSINESS_WALLET = privateKeyToAccount(keccak256(toBytes(`TEST ${J} business wallet`)));
const OTHER_WALLET = privateKeyToAccount(keccak256(toBytes(`TEST ${J} someone else`)));
const CONTRACTOR_WALLET = privateKeyToAccount(keccak256(toBytes(`TEST ${J} contractor wallet`)));

test.describe.configure({ mode: 'default' });

const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** `who`'s next authenticator code, keeping its step in the run file so no code is used twice; none for someone with no authenticator. */
async function codeFor(who) {
  const factor = run.read().factors?.[who.email];
  if (!factor) return undefined;
  const { totp } = await totpLib();
  const next = await nextCode(totp, factor.secret, factor.step);
  const { factors } = run.read();
  run.write({ factors: { ...factors, [who.email]: { ...factor, step: next.step } } });
  return next.code;
}

/** Confirms the room's step-up with `who`'s next authenticator code. */
async function stepUp(page, who) {
  const confirm = page.getByTestId('step-up-confirm');
  await confirm.getByLabel('Authenticator code', { exact: true }).fill(await codeFor(who));
  await confirm.getByRole('button', { name: 'Confirm', exact: true }).click();
}

/** Signs in in the browser with the password and, once they have one, `who`'s next authenticator code. */
async function signIn(page, who) {
  actedAs(who);
  const totpCode = await codeFor(who);
  await page.goto('/login');
  if (totpCode) await page.fill('input[name=totp]', totpCode);
  await page.fill('input[name=identifier]', who.email);
  await page.fill('input[name=password]', who.password);
  await page.getByRole('button', { name: /^sign in$/i }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

/** The ledger's figures for `who`, signed in with their next code. */
async function ledgerOf(who) {
  return (await ledgerApi(who, { totpCode: await codeFor(who) })).balances();
}

/** The person's own svc-bank API through Edge, with a session of its own (not the browser's), kept a few minutes so each call spends no new code. */
const sessions = new Map();
/** The headers of `who`'s kept API session, for identity calls made beside the bank's. */
const tokens = new Map();
async function bankHeaders(who) {
  await bank(who);
  return { headers: tokens.get(who.email) };
}
async function bank(who) {
  const held = sessions.get(who.email);
  if (held && Date.now() - held.at < 4 * 60_000) return held.client;
  const totpCode = await codeFor(who);
  const { status, body: login } = await fetch(`${EDGE}/api/identity/trpc/auth.login`, {
    method: 'POST',
    headers: { origin: ORIGIN, 'content-type': 'application/json' },
    body: JSON.stringify({ deviceKey: DEVICE_KEY, identifier: who.email, password: who.password, ...(totpCode ? { totpCode } : {}) }),
  }).then(json);
  const token = login?.result?.data?.accessToken;
  if (!token) throw new Error(`sign-in for ${who.email} refused: ${status} ${JSON.stringify(login).slice(0, 300)}`);
  const headers = { origin: ORIGIN, authorization: `Bearer ${token}` };
  tokens.set(who.email, headers);
  const answer = async (res) => {
    const body = await res.json();
    if (!res.ok)
      return {
        ok: false,
        status: res.status,
        code: body?.error?.data?.intafacedCode ?? body?.error?.data?.cause?.code ?? body?.error?.data?.code,
        body,
      };
    return { ok: true, data: body.result.data };
  };
  const client = {
    userId: login.result.data.userId,
    query: (procedure, input) =>
      fetch(`${EDGE}/api/bank/trpc/${procedure}?input=${encodeURIComponent(JSON.stringify(input))}`, { headers }).then(answer),
    mutate: (procedure, input) =>
      fetch(`${EDGE}/api/bank/trpc/${procedure}`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify(input),
      }).then(answer),
  };
  sessions.set(who.email, { at: Date.now(), client });
  return client;
}

/** `who`'s own fresh step-up for approving `runId`, confirmed by API with their next authenticator code: the single-use approval id. */
async function approveRunStepUp(who, runId) {
  const { headers } = await bankHeaders(who);
  const post = (route, body) =>
    fetch(`${EDGE}/api/identity/trpc/${route}`, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }).then(json);
  const begun = await post('stepUp.begin', {
    scope: 'bank.step_up.businessPayouts.approveRun',
    purpose: 'businessPayouts.approveRun',
    target: runId,
    fields: { runId },
  });
  const challengeId = begun.body?.result?.data?.challengeId;
  if (begun.status !== 200 || !challengeId)
    throw new Error(`step-up begin refused: ${begun.status} ${JSON.stringify(begun.body).slice(0, 300)}`);
  const done = await post('stepUp.complete', { challengeId, totpCode: await codeFor(who) });
  const approval = done.body?.result?.data?.stepUpApprovalId;
  if (done.status !== 200 || !approval)
    throw new Error(`step-up complete refused: ${done.status} ${JSON.stringify(done.body).slice(0, 300)}`);
  return approval;
}

function ok(res) {
  expect(res.ok, JSON.stringify(res.body ?? {}).slice(0, 400)).toBe(true);
  return res.data;
}

async function person(page, prefix, options = {}) {
  const handle = `${prefix}${RUN}${randomBytes(2).toString('hex')}`;
  const who = { handle, email: `${handle}@local-test.invalid`, password: `TEST-${randomBytes(9).toString('base64url')}-9a` };
  await signUpInBrowser(page, who, options);
  await verify(page, who);
  return who;
}

/** The owner, the approver and a contractor, made once a run and kept in its run file. */
async function world(page) {
  const kept = run.read();
  if (kept.owner) return kept;
  const { totp } = await totpLib();
  const owner = await person(page, 'jb21o', { accountType: 'business' });
  await signIn(page, owner);
  const ownerFactor = await addAuthenticator(page, totp);
  const approver = await person(page, 'jb21a');
  await signIn(page, approver);
  const approverFactor = await addAuthenticator(page, totp);
  const contractor = await person(page, 'jb21c');
  run.reset({ factors: { [owner.email]: ownerFactor, [approver.email]: approverFactor } });
  ok(await (await bank(owner)).mutate('testPartner.set', { custody: 'off' }));
  const ownerLedger = await ledgerOf(owner);
  return run.write({ owner, approver, contractor, ownerLedger });
}

/** A business of the step's own: TEST 1000 USDT at the TEST partner, threshold 500, the approver on its team, its wallet connected. */
async function business(w, tag) {
  const own = await bank(w.owner);
  // The owner's bank money at the TEST partner, set again each time: a stack restart puts the switch back.
  ok(await own.mutate('testPartner.set', { custody: 'off' }));
  const accountId = randomUUID();
  const name = `TEST Payroll ${tag} ${RUN}`;
  ok(await own.mutate('business.create', { accountId, name, assetId: 'USDT', spendThreshold: THRESHOLD }));
  const funded = ok(await own.mutate('testPartner.fundBusiness', { accountId, fundId: `jb21-${accountId}`.slice(0, 64), amount: FUNDED }));
  expect(funded).toMatchObject({ label: PARTNER_BANK, assetId: 'USDT', balance: FUNDED });
  const invite = ok(
    await own.mutate('businessTeam.invite', { accountId, inviteId: randomUUID(), email: null, role: 'checker', roleId: null }),
  );
  ok(await (await bank(w.approver)).mutate('businessTeam.acceptInvite', { token: invite.token }));
  const offer = ok(await own.mutate('businessPayouts.walletOffer', { accountId, address: BUSINESS_WALLET.address }));
  const signature = await BUSINESS_WALLET.signMessage({ message: offer.message });
  ok(await own.mutate('businessPayouts.connectWallet', { offerId: offer.offerId, signature }));
  return { own, accountId, name };
}

/** The TEST partner bank's own record, on loopback (svc-bank src/partner/test-partner-record.ts), as J-bank-03 reads it. */
const PARTNER_RECORD = `http://127.0.0.1:${STACK_PORTS.bank}/test-partner`;

/** The business's own account on the partner's book (svc-bank business-team.ts businessPartnerAccount). */
const partnerOwner = (accountId) => `business:${accountId}`;

/**
 * The business's USDT at the partner: what the partner's own book says it holds, read straight from the TEST partner
 * bank's record through the outside record read (venue.mjs venueBalance), never through the business's bank API; the
 * app's figure must equal it, and is returned.
 */
async function held(own, accountId) {
  const theirs = (await venueBalance(partnerOwner(accountId), 'USDT', PARTNER_RECORD)).total;
  const ours = ok(await own.query('businessTeam.overview', { accountId })).partner.amount;
  expect(sameDecimal(ours, theirs), `the app shows ${ours}, the partner's book holds ${theirs}`).toBe(true);
  return ours;
}

/** Every instruction the partner's own book lists as leaving the business's account (under `key` when given), oldest first. */
async function partnerSent(accountId, key = null) {
  const moves = (await venueRecord(partnerOwner(accountId), '/moves', {}, PARTNER_RECORD, null)).value;
  return moves.filter((m) => m.from.owner === partnerOwner(accountId) && (key === null || m.key === key));
}

/** The partner's book holds exactly one instruction under `key`: move `id`, `amount` USDT out of the business's account. */
async function oneAtPartner(accountId, key, id, amount) {
  const theirs = await partnerSent(accountId, key);
  expect(theirs).toHaveLength(1);
  expect(theirs[0]).toMatchObject({ id, key, from: { owner: partnerOwner(accountId), assetId: 'USDT', spaceId: null } });
  expect(sameDecimal(theirs[0].amount, amount), `the partner's instruction is ${theirs[0].amount}, not ${amount}`).toBe(true);
}

/**
 * `who` signed in, in Business mode on `name`, at the payouts room. The pick is saved on the account's view record a
 * moment later (shared/view-sync.ts), and that record wins on the next load; so the room is read until it names the
 * business just picked, picking again if a load beat the save.
 */
async function inBusiness(page, who, name) {
  await signOutBrowser(page.context());
  await signIn(page, who);
  await page.goto('/home');
  for (let attempt = 1; ; attempt++) {
    const saved = page
      .waitForResponse((r) => r.url().includes('/preferences.set') && r.request().method() === 'POST', { timeout: 5_000 })
      .catch(() => null);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByTestId('profile-business').filter({ hasText: name }).click();
    await page.waitForURL('**/pay/merchant');
    await saved;
    await page.goto('/bank/business/payouts');
    const shown = page.getByTestId('payouts-business');
    await expect(shown).toBeVisible();
    if ((await shown.textContent()) === name || attempt === 3) break;
  }
  await expect(page.getByTestId('payouts-business')).toHaveText(name);
}

async function ledgerUnchanged(w) {
  expect(await ledgerOf(w.owner)).toEqual(w.ownerLedger);
}

const csvFile = (rows) => ({
  name: 'payroll.csv',
  mimeType: 'text/csv',
  buffer: Buffer.from(['name,iban,amount,currency,reference', ...rows].join('\n')),
});

async function importInApp(page, rows) {
  const form = page.getByRole('form', { name: 'Import file' });
  await form.getByLabel('Payments file (CSV)').setInputFiles(csvFile(rows));
  await form.getByRole('button', { name: 'Import file' }).click();
  await expect(page.getByTestId('payouts-notice')).toContainText('File imported');
  return page.getByTestId('bulk-run');
}

test(`${J} #1 imports a CSV with 3 good lines, one bad amount and one duplicate: a validation report listing exactly the two lines with codes; nothing is held`, async ({
  page,
}) => {
  test.setTimeout(900_000);
  const w = await world(page);
  const { own, accountId, name } = await business(w, 'import');
  await inBusiness(page, w.owner, name);

  const runView = await importInApp(page, [
    `TEST Ana,${IBANS[0]},100.00,USDT,Nov`,
    `TEST Ben,${IBANS[1]},150.50,USDT,Nov`,
    `TEST Cy,${IBANS[2]},49.50,USDT,Nov`,
    `TEST Dee,FR1420041010050500013M02606,12.3.4,USDT,Nov`,
    `TEST Ana,${IBANS[0]},100.00,USDT,Nov`,
  ]);
  await expect(runView).toHaveAttribute('data-status', 'draft');
  // Exactly the two lines, each with its code.
  const issues = page.getByTestId('bulk-issue');
  await expect(issues).toHaveCount(2);
  await expect(issues.nth(0)).toHaveAttribute('data-line', '4');
  await expect(issues.nth(0)).toHaveAttribute('data-code', 'amount_invalid');
  await expect(issues.nth(1)).toHaveAttribute('data-line', '5');
  await expect(issues.nth(1)).toHaveAttribute('data-code', 'duplicate_line');
  await expect(page.getByTestId('bulk-report')).toContainText('Nothing is held');
  await expect(page.getByTestId('bulk-line')).toHaveCount(3);

  // Nothing is held: the run is a draft with no partner instruction, and the partner's figure is unchanged.
  const runs = ok(await own.query('businessPayouts.runs', { accountId }));
  expect(runs).toHaveLength(1);
  expect(runs[0]).toMatchObject({ status: 'draft', total: '300', partnerMoveId: null, sentAt: null });
  expect(runs[0].issues.map((i) => [i.line, i.code])).toEqual([
    [4, 'amount_invalid'],
    [5, 'duplicate_line'],
  ]);
  await expect(page.getByTestId('payouts-balance')).toHaveAttribute('data-amount', FUNDED);
  expect(await held(own, accountId)).toBe(FUNDED);
  await ledgerUnchanged(w);
});

test(`${J} #2 funds and confirms the batch: a funding step; at or above the threshold, approval is required; one instruction to the partner per run, sent once`, async ({
  page,
}) => {
  test.setTimeout(900_000);
  const w = await world(page);
  const { own, accountId, name } = await business(w, 'fund');
  await inBusiness(page, w.owner, name);

  // Under the threshold: the funding step, then one instruction, sent once.
  let runView = await importInApp(page, [`TEST Ana,${IBANS[0]},100,USDT,Nov`, `TEST Ben,${IBANS[1]},200,USDT,Nov`]);
  const funding = page.getByTestId('bulk-funding');
  await expect(funding).toBeVisible();
  await expect(funding.getByTestId('bulk-total')).toHaveAttribute('data-amount', '300');
  await expect(funding).toContainText(`Balance at ${PARTNER_BANK}: ${FUNDED} USDT`);
  await funding.getByRole('button', { name: 'Confirm and send' }).click();
  await stepUp(page, w.owner);
  await expect(runView).toHaveAttribute('data-status', 'sent');
  await expect(page.getByTestId('bulk-status')).toHaveText(`Sent once to ${PARTNER_BANK}`);
  const small = ok(await own.query('businessPayouts.runs', { accountId }))[0];
  expect(small).toMatchObject({ status: 'sent', total: '300', approvalsNeeded: 0, threshold: THRESHOLD });
  expect(small.partnerKey).toBe(`bank.business.bulk-pay:${small.id}`);
  expect(small.partnerMoveId).toBeTruthy();
  // One instruction for all recipients: the partner took both lines in it.
  expect(small.partnerPayees).toBe(2);
  await expect(page.getByTestId('bulk-payees')).toHaveAttribute('data-count', '2');
  expect(await held(own, accountId)).toBe('700');
  // The partner's own book: one instruction under the run key, the move the run names, the run's 300 out of the business.
  await oneAtPartner(accountId, small.partnerKey, small.partnerMoveId, '300');
  // Sent once: confirming again answers the same run and the same partner move, and nothing more moves.
  const again = ok(await own.mutate('businessPayouts.confirmRun', { runId: small.id }));
  expect(again).toMatchObject({ status: 'sent', partnerMoveId: small.partnerMoveId });
  expect(await held(own, accountId)).toBe('700');
  await oneAtPartner(accountId, small.partnerKey, small.partnerMoveId, '300');

  // A second run cannot reuse or blank the run key.
  expect(
    await own.mutate('businessPayouts.importRun', {
      accountId,
      runId: small.id,
      csv: `name,iban,amount,currency\nTEST Cy,${IBANS[2]},5,USDT`,
    }),
  ).toMatchObject({
    ok: false,
    code: 'bank.business_request_conflict',
  });
  expect(
    await own.mutate('businessPayouts.importRun', { accountId, runId: '', csv: `name,iban,amount,currency\nTEST Cy,${IBANS[2]},5,USDT` }),
  ).toMatchObject({
    ok: false,
    status: 400,
  });
  // A line in a different asset from the debit account is refused and sends nothing.
  const eur = ok(
    await own.mutate('businessPayouts.importRun', {
      accountId,
      runId: randomUUID(),
      csv: `name,iban,amount,currency\nTEST Cy,${IBANS[2]},5,EUR`,
    }),
  );
  expect(eur.issues.map((i) => i.code)).toEqual(['asset_mismatch']);
  expect(await own.mutate('businessPayouts.confirmRun', { runId: eur.id })).toMatchObject({ ok: false, code: 'bank.bulk_run_empty' });
  expect(await partnerSent(accountId, `bank.business.bulk-pay:${eur.id}`)).toEqual([]);
  expect(await partnerSent(accountId)).toHaveLength(1);

  // At the threshold: approval is required before anything is sent.
  await page.reload();
  runView = await importInApp(page, [`TEST Ana,${IBANS[0]},300,USDT,Dec`, `TEST Ben,${IBANS[1]},200,USDT,Dec`]);
  await page.getByTestId('bulk-funding').getByRole('button', { name: 'Confirm and send' }).click();
  await stepUp(page, w.owner);
  await expect(runView).toHaveAttribute('data-status', 'awaiting_approval');
  await expect(page.getByTestId('bulk-approval')).toContainText('another approver must approve it');
  await expect(page.getByRole('button', { name: 'Approve run' })).toHaveCount(0);
  const big = ok(await own.query('businessPayouts.runs', { accountId }))[0];
  expect(big).toMatchObject({ status: 'awaiting_approval', total: '500', approvalsNeeded: 1, partnerMoveId: null });
  // The owner's own call without a fresh confirmation is refused before any approval is written.
  expect(await own.mutate('businessPayouts.approveRun', { runId: big.id })).toMatchObject({
    ok: false,
    code: 'bank.step_up_required',
  });
  // With their own fresh confirmation for this run, the confirmer is still refused: a run needs a different approver.
  expect(
    await own.mutate('businessPayouts.approveRun', { runId: big.id, stepUpApprovalId: await approveRunStepUp(w.owner, big.id) }),
  ).toMatchObject({
    ok: false,
    code: 'bank.business_self_approve',
  });
  expect(await held(own, accountId)).toBe('700');
  // Nothing has reached the partner under the run waiting for approval.
  expect(await partnerSent(accountId, big.partnerKey)).toEqual([]);

  await inBusiness(page, w.approver, name);
  await expect(page.getByTestId('bulk-run')).toHaveAttribute('data-id', big.id);
  await page.getByRole('button', { name: 'Approve run' }).click();
  await stepUp(page, w.approver);
  await expect(page.getByTestId('bulk-run')).toHaveAttribute('data-status', 'sent');
  const sent = ok(await own.query('businessPayouts.run', { runId: big.id }));
  expect(sent.partnerKey).toBe(`bank.business.bulk-pay:${big.id}`);
  expect(sent.approvals).toHaveLength(1);
  expect(await held(own, accountId)).toBe('200');
  // Approved: the partner's book now lists that run's one instruction too, two runs and two instructions in all.
  await oneAtPartner(accountId, sent.partnerKey, sent.partnerMoveId, '500');
  expect((await partnerSent(accountId)).map((m) => m.key).sort()).toEqual([small.partnerKey, sent.partnerKey].sort());
  await ledgerUnchanged(w);
});

test(`${J} #3 adds a contractor and stores an invoice of TEST 500.00: the contractor record with the invoice`, async ({ page }) => {
  test.setTimeout(900_000);
  const w = await world(page);
  const { own, accountId, name } = await business(w, 'contractor');
  await inBusiness(page, w.owner, name);

  const add = page.getByRole('form', { name: 'Add contractor' });
  await add.getByLabel('Name').fill('TEST Dev Studio');
  await add.getByLabel('Payout IBAN').fill(IBANS[0]);
  await add.getByRole('button', { name: 'Add contractor' }).click();
  const row = page.getByTestId('contractor-row').filter({ hasText: 'TEST Dev Studio' });
  await expect(row).toBeVisible();
  await expect(row).toContainText('IBAN …3000');

  const invoice = page.getByRole('form', { name: 'Store invoice TEST Dev Studio' });
  await invoice.getByLabel('Invoice number').fill('TEST-INV-21');
  await invoice.getByLabel('Amount').fill('500.00');
  await invoice.getByRole('button', { name: 'Store invoice' }).click();
  const stored = row.getByTestId('invoice-row');
  await expect(stored).toHaveCount(1);
  await expect(stored).toHaveAttribute('data-number', 'TEST-INV-21');
  await expect(stored).toHaveAttribute('data-amount', '500');
  await expect(stored).toHaveAttribute('data-status', 'open');

  const list = ok(await own.query('businessPayouts.contractors', { accountId }));
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ name: 'TEST Dev Studio', ibanLast4: '3000', onboarded: 'business' });
  expect(list[0].invoices).toEqual([expect.objectContaining({ number: 'TEST-INV-21', amount: '500', assetId: 'USDT', status: 'open' })]);
  expect(await held(own, accountId)).toBe(FUNDED);
  await ledgerUnchanged(w);
});

test(`${J} #4 pays the contractor batch: approval rules apply; the intent row is written first; paid through the partner's payout rail, or with no rail the notice with rail.bank`, async ({
  page,
}) => {
  test.setTimeout(900_000);
  const w = await world(page);
  const { own, accountId, name } = await business(w, 'batch');
  // The business's approval rule (J-bank-19): a payment over 100 needs one approver.
  ok(
    await own.mutate('businessTeam.addRule', {
      accountId,
      ruleId: randomUUID(),
      overAmount: '100',
      payee: null,
      paymentType: null,
      approvals: 1,
    }),
  );
  const contractorId = randomUUID();
  ok(
    await own.mutate('businessPayouts.addContractor', {
      accountId,
      contractorId,
      name: 'TEST Dev Studio',
      email: null,
      iban: IBANS[1],
      walletAddress: null,
    }),
  );
  const c = ok(
    await own.mutate('businessPayouts.addInvoice', {
      contractorId,
      invoiceId: randomUUID(),
      number: 'TEST-INV-41',
      amount: '500.00',
      dueDate: null,
    }),
  );
  const invoiceId = c.invoices[0].id;

  await inBusiness(page, w.owner, name);
  const pay = page.getByRole('form', { name: 'Pay selected invoices' });
  await pay.getByLabel(/Pay invoice TEST-INV-41/).check();
  await pay.getByRole('button', { name: 'Pay selected invoices' }).click();
  await stepUp(page, w.owner);
  const batchRow = page.getByTestId('batch-row');
  await expect(batchRow).toHaveCount(1);
  // The rule applies: the batch waits for an approver, and nothing has reached the partner.
  await expect(batchRow).toHaveAttribute('data-status', 'awaiting_approval');
  await expect(batchRow.getByTestId('batch-status')).toHaveText('Waiting for 1 approval(s) under your approval rules');
  // The intent row is written first: it is there, with its key, before any partner move.
  const intent = ok(await own.query('businessPayouts.batches', { accountId }))[0];
  expect(intent).toMatchObject({ status: 'awaiting_approval', total: '500', approvalsNeeded: 1, partnerMoveId: null, sentAt: null });
  expect(intent.partnerKey).toBe(`bank.business.contractor-batch:${intent.id}`);
  expect(intent.lines).toEqual([expect.objectContaining({ invoiceId, number: 'TEST-INV-41', amount: '500' })]);
  expect(await held(own, accountId)).toBe(FUNDED);
  expect(await partnerSent(accountId, intent.partnerKey)).toEqual([]);
  expect(await own.mutate('businessPayouts.approveBatch', { batchId: intent.id })).toMatchObject({
    ok: false,
    code: 'bank.business_self_approve',
  });

  await inBusiness(page, w.approver, name);
  await page.getByTestId('batch-row').getByRole('button', { name: 'Approve batch' }).click();
  await expect(page.getByTestId('batch-row')).toHaveAttribute('data-status', 'sent');
  await expect(page.getByTestId('batch-status')).toHaveText(`Paid through ${PARTNER_BANK}’s payout rail`);
  const sent = ok(await own.query('businessPayouts.batches', { accountId }))[0];
  expect(sent).toMatchObject({ id: intent.id, status: 'sent', refusalCode: null, partnerPayees: 1 });
  await expect(page.getByTestId('batch-payees')).toHaveAttribute('data-count', '1');
  expect(sent.partnerMoveId).toBeTruthy();
  expect(sent.approvals).toHaveLength(1);
  expect(ok(await own.query('businessPayouts.contractors', { accountId }))[0].invoices[0].status).toBe('paid');
  expect(await held(own, accountId)).toBe('500');
  // Paid through the partner: its own book lists one instruction under the batch key, the move the batch names, 500 out.
  await oneAtPartner(accountId, intent.partnerKey, sent.partnerMoveId, '500');
  // Paid once: the same batch again is the same, and nothing more moves.
  expect(ok(await own.mutate('businessPayouts.payBatch', { accountId, batchId: intent.id, invoiceIds: [invoiceId] }))).toMatchObject({
    status: 'sent',
    partnerMoveId: sent.partnerMoveId,
  });
  expect(await held(own, accountId)).toBe('500');
  await oneAtPartner(accountId, intent.partnerKey, sent.partnerMoveId, '500');
  expect(await partnerSent(accountId)).toHaveLength(1);
  await ledgerUnchanged(w);

  // With no rail: a business whose money no partner bank holds (the approver's own, its bank money not at the TEST
  // partner) pays a batch. The intent row is kept, refused with the notice naming rail.bank; nothing moves or posts.
  const mine = await bank(w.approver);
  const approverLedger = await ledgerOf(w.approver);
  const noRail = randomUUID();
  const noRailName = `TEST Payroll norail ${RUN}`;
  ok(await mine.mutate('business.create', { accountId: noRail, name: noRailName, assetId: 'USDT', spendThreshold: THRESHOLD }));
  expect(ok(await mine.query('businessTeam.overview', { accountId: noRail })).partner).toBeNull();
  const other = randomUUID();
  ok(
    await mine.mutate('businessPayouts.addContractor', {
      accountId: noRail,
      contractorId: other,
      name: 'TEST Dev Studio',
      email: null,
      iban: IBANS[2],
      walletAddress: null,
    }),
  );
  ok(
    await mine.mutate('businessPayouts.addInvoice', {
      contractorId: other,
      invoiceId: randomUUID(),
      number: 'TEST-INV-42',
      amount: '500.00',
      dueDate: null,
    }),
  );
  await inBusiness(page, w.approver, noRailName);
  const payNoRail = page.getByRole('form', { name: 'Pay selected invoices' });
  await payNoRail.getByLabel(/Pay invoice TEST-INV-42/).check();
  await payNoRail.getByRole('button', { name: 'Pay selected invoices' }).click();
  await stepUp(page, w.approver);
  const refusedRow = page.getByTestId('batch-row');
  await expect(refusedRow).toHaveAttribute('data-status', 'refused');
  await expect(refusedRow).toHaveAttribute('data-refusal', 'rail.bank');
  await expect(refusedRow.getByTestId('batch-status')).toContainText('no partner payout rail carries it here (rail.bank)');
  const kept = ok(await mine.query('businessPayouts.batches', { accountId: noRail }));
  expect(kept).toHaveLength(1);
  expect(kept[0]).toMatchObject({ status: 'refused', refusalCode: 'rail.bank', total: '500', partnerMoveId: null, sentAt: null });
  expect(kept[0].partnerKey).toBe(`bank.business.contractor-batch:${kept[0].id}`);
  expect(ok(await mine.query('businessPayouts.contractors', { accountId: noRail }))[0].invoices[0].status).toBe('open');
  // No partner's book lists anything out of that business.
  expect(await partnerSent(noRail)).toEqual([]);
  expect(await ledgerOf(w.approver)).toEqual(approverLedger);
});

test(`${J} #5 sets up recurring crypto payroll with payslips and contractor self-onboarding: each run is signed by the business's own wallet; INTAFACED holds no vault`, async ({
  page,
}) => {
  test.setTimeout(900_000);
  const w = await world(page);
  const { own, accountId, name } = await business(w, 'crypto');
  await inBusiness(page, w.owner, name);
  await expect(page.getByTestId('payroll-wallet')).toHaveAttribute('data-address', BUSINESS_WALLET.address.toLowerCase());

  // Contractor self-onboarding: a one-use link the contractor opens and fills in with their own wallet.
  await page.getByRole('button', { name: 'Create onboarding link' }).click();
  const link = (await page.getByTestId('invite-link').textContent()).trim();
  expect(link).toContain('/bank/business/contractor-join?token=');
  await signOutBrowser(page.context());
  await signIn(page, w.contractor);
  await page.goto(new URL(link).pathname + new URL(link).search);
  await expect(page.getByTestId('contractor-join')).toContainText(`Add your details for ${name}`);
  const join = page.getByRole('form', { name: 'Add my details' });
  await join.getByLabel('Name').fill('TEST Remote Dev');
  await join.getByLabel('Wallet address for crypto payroll (optional)').fill(CONTRACTOR_WALLET.address);
  await join.getByRole('button', { name: 'Add my details' }).click();
  await expect(page.getByTestId('payouts-notice')).toHaveText(`You are now a contractor of ${name}.`);
  const people = ok(await own.query('businessPayouts.contractors', { accountId }));
  expect(people).toEqual([
    expect.objectContaining({ name: 'TEST Remote Dev', onboarded: 'self', walletAddress: CONTRACTOR_WALLET.address.toLowerCase() }),
  ]);

  // The schedule, then one month's run with its payslips.
  await inBusiness(page, w.owner, name);
  await expect(page.getByTestId('contractor-row').filter({ hasText: 'TEST Remote Dev' })).toContainText('added themselves');
  const setup = page.getByRole('form', { name: 'Set up payroll' });
  await setup.getByLabel('Payroll name').fill('TEST Monthly payroll');
  await setup.getByLabel('Day of the month (1 to 28)').fill('25');
  await setup.getByLabel('Amount for TEST Remote Dev').fill('250');
  await setup.getByRole('button', { name: 'Set up payroll' }).click();
  const payroll = page.getByTestId('payroll-row').filter({ hasText: 'TEST Monthly payroll' });
  await expect(payroll).toContainText('Monthly on day 25, in USDT');
  const prepare = page.getByRole('form', { name: 'Prepare run TEST Monthly payroll' });
  await prepare.getByLabel('Month (YYYY-MM)').fill('2026-12');
  await prepare.getByRole('button', { name: 'Prepare run' }).click();
  const runView = payroll.locator('[data-testid="payroll-run"][data-period="2026-12"]');
  await expect(runView).toHaveAttribute('data-status', 'awaiting_signature');
  await expect(runView.getByTestId('payslip-row')).toHaveCount(1);
  await expect(runView.getByTestId('payslip-row')).toHaveAttribute('data-amount', '250');
  await expect(runView.getByTestId('payslip-row')).toContainText(`TEST Remote Dev: 250 USDT to ${CONTRACTOR_WALLET.address.toLowerCase()}`);
  const message = (await runView.getByTestId('sign-message').textContent()) ?? '';
  expect(message).toContain(`From your wallet: ${BUSINESS_WALLET.address.toLowerCase()}`);

  // Signed by anyone but the business's own wallet: refused, and the run stays unsigned.
  const sign = page.getByRole('form', { name: 'Submit signature 2026-12' });
  await sign.getByLabel('Signature').fill(await OTHER_WALLET.signMessage({ message }));
  await sign.getByRole('button', { name: 'Submit signature' }).click();
  await expect(page.getByTestId('payouts-refusal')).toHaveAttribute('data-code', 'bank.payroll_signature_invalid');
  await expect(runView).toHaveAttribute('data-status', 'awaiting_signature');
  // Signed by the business's own wallet.
  await sign.getByLabel('Signature').fill(await BUSINESS_WALLET.signMessage({ message }));
  await sign.getByRole('button', { name: 'Submit signature' }).click();
  await expect(runView).toHaveAttribute('data-status', 'signed');
  await expect(runView.getByTestId('payroll-run-status')).toHaveText(
    `Signed by the business’s own wallet ${BUSINESS_WALLET.address.toLowerCase()}`,
  );
  await expect(runView.getByTestId('payroll-rail')).toContainText('INTAFACED holds no vault');

  const [p] = ok(await own.query('businessPayouts.payrolls', { accountId }));
  expect(p.runs).toHaveLength(1);
  expect(p.runs[0]).toMatchObject({
    period: '2026-12',
    status: 'signed',
    runKey: `bank.business.crypto-payroll:${p.id}:2026-12`,
    walletAddress: BUSINESS_WALLET.address.toLowerCase(),
    total: '250',
  });
  // INTAFACED holds no vault: nothing moved at the partner (its own book lists nothing out of the business, none under the
  // run key, and the same balance) and nothing was posted.
  expect(await held(own, accountId)).toBe(FUNDED);
  expect(await partnerSent(accountId)).toEqual([]);
  expect(await partnerSent(accountId, p.runs[0].runKey)).toEqual([]);
  await ledgerUnchanged(w);
});
