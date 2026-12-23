// World: book, restart, stack
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { EDGE, ORIGIN, ROOT, api, journeyState, json, mailedLines, tool } from './stack.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { signInWithCode } from './merchant.mjs';
import { venueForThisFile } from './venue.mjs';
import { fundAtPartner, holdAtPartner, partnerBookMoves, partnerMainBalance, setPartner } from './partner.mjs';
import { LOCAL_TEST_SANCTIONED_ADDRESS } from '../../../../tooling/scripts/local-test-facts.mjs';

// J-wallet-01's partner Withdraw: Assets' Withdraw on the partner account is a real withdrawal, not a read-only panel.
// On the launch model INTAFACED holds no customer money and the TEST partner bank holds the person's money, so
// the withdrawal is one the partner carries out for them: they pick a coin and a network, type an outside address and an
// amount, read the partner's fee before confirming, confirm once, and find the withdrawal in Activity with its status.
// It is no step of J-wallet-01 (#3 holds the partner's holds on the same view), so it is a part file with its own person.
// Laptop (1440x900) and phone (390x844) each send once, each confirmed with a fresh authenticator code ("Confirm it's
// you"), as any withdrawal is. TEST setup: the person's bank money held at the TEST partner (`testPartner.set({ custody:
// 'off' })`), TEST 100 USDT paid in there, then an authenticator app added, and one TEST outside address on TEST Base
// and one on TEST Ethereum saved to the bank's address book through its own API (the beta has no screen for it), each
// approved by its emailed link and past its cooling-off (the wait stood in for by `local-test-stack.mjs age-addresses`):
// a send out goes only to a ready address. Every figure is TEST.
const J = 'J-wallet-01';
const run = journeyState(`${J}-partner-withdraw-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const PARTNER_BANK = 'TEST partner bank';
/** The TEST partner's own fee for a send out to an address (svc-bank `partner::SEND_OUT_FEE`), a TEST value. */
const PARTNER_FEE = '1';
const LAPTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: 'default' });
// Assets' partner Withdraw is on the launch model's Assets, which draws with svc-trade's user-venue door on; off, /money
// is today's portfolio. On for this file, off after it, as J-wallet-01 does.
venueForThisFile(test);

function state() {
  const s = run.read();
  if (!s.account || !s.secret || !s.base || !s.ethereum)
    throw new Error(`${J}'s partner Withdraw TEST setup made no account, so this check has no one to act as`);
  return s;
}
const account = () => state().account;
const totpLib = () => import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));

/** The next authenticator code; its step is kept in the run's state, so no code is used twice, across tests too. */
async function freshCode() {
  const now = state();
  const { totp } = await totpLib();
  const next = await nextCode(totp, now.secret, now.step);
  run.reset({ ...now, step: next.step });
  return next.code;
}

/** Saves `who`'s USDT addresses to the bank's address book and approves each by its emailed link, as the owner after "Confirm it's you". */
async function saveAndApprove(who, addresses) {
  const session = await api(who, { totpCode: await freshCode() });
  const data = (res, what) => {
    if (res.status !== 200) throw new Error(`${what} refused: ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`);
    return res.body.result.data;
  };
  const stepped = await session.post('/api/identity/trpc/auth.stepUp', { totpCode: await freshCode() });
  const { accessToken } = data(stepped, 'the fresh confirmation');
  const confirmed = (procedure, body) =>
    fetch(`${EDGE}/api/bank/trpc/${procedure}`, {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(body),
    }).then(json);
  const mails = () => mailedLines(who.email, 'withdraw-address-approval');
  for (const { label, network, ref } of addresses) {
    const saved = await confirmed('ramps.destinations.save', { assetId: 'USDT', network, ref, label });
    const { destinationId } = data(saved, `saving ${label}`);
    const seen = mails().length;
    data(await session.post('/api/bank/trpc/ramps.destinations.approval.requestMail', { destinationId }), `the approval mail for ${label}`);
    await expect.poll(() => mails().length, { timeout: 20_000 }).toBeGreaterThan(seen);
    const token = /link=approveAddress\?token=(\S+)/.exec(mails().at(-1))?.[1];
    expect(token, `the approval link mailed for ${label}`).toBeTruthy();
    data(await confirmed('ramps.destinations.approval.confirmLink', { token }), `approving ${label}`);
  }
}

/** A fresh TEST outside address: nobody's, on no list. */
const outsideAddress = () => `0x${randomBytes(20).toString('hex')}`;

test.beforeAll(async ({ browser }) => {
  if (process.env.JOURNEY_RUN_ID && run.read().account) return;
  test.setTimeout(480_000);
  const page = await browser.newPage();
  try {
    const who = await signUp(page, 'jwpw');
    await verify(page, who);
    // The person's bank money at the TEST partner, with TEST 100 USDT there, before the second factor is added.
    await holdAtPartner(who);
    const session = await api(who);
    const tag = `${process.env.JOURNEY_RUN_ID ?? 'local'}${session.userId}`.replace(/[^A-Za-z0-9-]/g, '').slice(-40);
    await fundAtPartner(who, `jwpw-${tag}`, 'USDT', '100');
    await signIn(page, who);
    const { totp } = await totpLib();
    const { secret, step } = await addAuthenticator(page, totp);
    const base = outsideAddress();
    const ethereum = outsideAddress();
    run.reset({ account: who, secret, step, base, ethereum });
    // The two outside addresses, saved and approved by their emailed links, then past their cooling-off.
    await saveAndApprove(who, [
      { label: 'TEST partner Base wallet', network: 'base', ref: base },
      { label: 'TEST partner Ethereum wallet', network: 'ethereum', ref: ethereum },
    ]);
    expect(tool('local-test-stack.mjs', 'age-addresses', who.email, '25')).toContain('2 saved address(es)');
  } finally {
    await page.close();
  }
});

/** Opens Withdraw from the partner account on Assets and returns its form. */
async function openWithdraw(page) {
  await page.goto('/money');
  await page.getByTestId('source-partner').getByRole('button', { name: 'Withdraw', exact: true }).click();
  await expect(page).toHaveURL(/\/money\?withdraw=partner$/);
  const sheet = page.getByTestId('partner-withdraw-sheet');
  const form = sheet.getByTestId('partner-send');
  await expect(form).toBeVisible({ timeout: 30_000 });
  return form;
}

/** Fills the form: coin, network, address and amount, each a control the person can see and use. */
async function fill(form, { asset = 'USDT', network, address, amount }) {
  await form.getByLabel('Coin', { exact: true }).selectOption(asset);
  await form.getByLabel('Network', { exact: true }).selectOption(network);
  await form.getByLabel('Address', { exact: true }).fill(address);
  await form.getByLabel('Amount', { exact: true }).fill(amount);
}

/** The partner's moves for this send, under its business key: the amount out, then the partner's fee. */
const sendMoves = (moves) => moves.filter((m) => m.key.startsWith('bank.partner-send:'));

/** Sends `amount` USDT to the saved address on `network`, reading the fee first; returns what the partner recorded. */
async function sendOnce(page, userId, { network, networkLabel, amount, before }) {
  const address = state()[network];
  const form = await openWithdraw(page);
  await fill(form, { network, address, amount });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  const quote = form.getByTestId('partner-send-quote');
  await expect(quote).toBeVisible();
  // The fee before confirming: the partner's own fee, what leaves the balance (amount plus fee) and what arrives.
  await expect(quote).toHaveAttribute('data-fee', PARTNER_FEE);
  await expect(quote.locator('[data-cell="fee"]')).toHaveText(`${PARTNER_FEE} USDT`);
  const total = String(Number(amount) + Number(PARTNER_FEE));
  await expect(quote.locator('[data-cell="total"]')).toHaveText(`${total} USDT`);
  await expect(quote.locator('[data-cell="arrives"]')).toHaveText(`${amount} USDT`);
  await expect(quote.locator('[data-cell="network"]')).toHaveText(networkLabel);
  await expect(quote.locator('[data-cell="address"]')).toHaveText(address);
  // Reading the fee moves nothing.
  expect(sendMoves(await partnerBookMoves(userId))).toHaveLength(before);
  await form.getByRole('button', { name: `Withdraw ${amount} USDT`, exact: true }).click();
  // Sending money out needs a fresh second factor.
  const dialog = page.getByRole('dialog', { name: 'Confirm it’s you', exact: true });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Sending money out of your account needs a fresh confirmation.');
  await dialog.getByLabel('Authenticator code or recovery code', { exact: true }).fill(await freshCode());
  await dialog.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const done = form.getByTestId('partner-send-done');
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(done).toContainText(`Sent by ${PARTNER_BANK}`);
  const moveId = await done.getAttribute('data-move');
  expect(moveId).toBeTruthy();
  // At the partner: one move of the amount out to the address, and one of the partner's fee, under one key.
  const moves = sendMoves(await partnerBookMoves(userId));
  expect(moves).toHaveLength(before + 2);
  const out = moves.find((m) => m.id === moveId);
  expect(out).toMatchObject({ amount, from: { owner: userId, assetId: 'USDT' }, sentTo: { networkId: network, address } });
  const fee = moves.find((m) => m.key === `${out.key}:fee`);
  expect(fee).toMatchObject({ amount: PARTNER_FEE, from: { owner: userId, assetId: 'USDT' } });

  // Activity: the withdrawal with its status, named with the partner, its reference the partner's move.
  await page.getByRole('link', { name: 'See it in Activity', exact: true }).click();
  await expect(page).toHaveURL(/\/money\/activity/);
  const row = page.locator(`[data-testid="money-act"][data-ref="${moveId}"]`);
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row).toHaveAttribute('data-kind', 'withdrawal');
  await expect(row).toHaveAttribute('data-source', 'partner');
  await expect(row.getByTestId('money-act__status')).toHaveText('Completed');
  await expect(row.getByTestId('money-act__amount')).toContainText(`−${amount.includes('.') ? amount : `${amount}.00`}`);
  // A laptop names the address in the row itself; on both, the opened entry names it.
  if (page.viewportSize().width === LAPTOP.width) await expect(row.getByTestId('money-act__sub')).toContainText(address);
  await row.getByTestId('money-act__title').click();
  const entry = page.getByTestId('money-entry').and(page.locator(`[data-entry="${await row.getAttribute('data-entry')}"]`));
  await expect(entry.getByText(address)).toBeVisible();
  return { userId, address, moveId };
}

test('partner Withdraw: an address, a network and an amount, the partner fee before confirming, then the withdrawal in Activity, on a laptop and a phone', async ({
  page,
}) => {
  test.setTimeout(300_000);
  const who = account();
  // One API session for the whole file: its reads and the partner's switches are not what this checks a code for.
  const session = await api(who, { totpCode: await freshCode() });
  const ledgerStart = await session.balances();
  const start = Number(await partnerMainBalance(session.userId));
  // TEST 100 USDT paid in by the setup; a retry of this test starts from what an earlier try left.
  expect(start).toBeGreaterThanOrEqual(37);
  const sentBefore = sendMoves(await partnerBookMoves(session.userId)).length;
  // Signs in with the next code, the shared form helper keeping its step; the run's state then holds that step.
  const { totp } = await totpLib();
  const person = { ...who, totp, secret: state().secret, step: state().step };
  await signInWithCode(page, person, '/money');
  run.reset({ ...state(), step: person.step });

  // Laptop. Refusals first, each moving nothing: a mistyped address is refused before any call, a sanctioned one by
  // name, one not in the address book (or saved for another network) by the address-book gate, an amount past what the partner lets go now names that figure, and while the partner does not say its fee
  // the fee reads "not known" and nothing can be confirmed.
  await page.setViewportSize(LAPTOP);
  let form = await openWithdraw(page);
  await fill(form, { network: 'base', address: '0x1234', amount: '5' });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  await expect(form.getByTestId('partner-send-address-error')).toHaveText('This is not an address on TEST Base.');
  await expect(form.getByTestId('partner-send-quote')).toHaveCount(0);

  await fill(form, { network: 'base', address: LOCAL_TEST_SANCTIONED_ADDRESS, amount: '5' });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  await expect(form.getByTestId('partner-send-refused')).toHaveAttribute('data-code', 'bank.destination_sanctions_listed');

  await fill(form, { network: 'base', address: outsideAddress(), amount: '5' });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  const unsaved = form.getByTestId('partner-send-refused');
  await expect(unsaved).toHaveAttribute('data-code', 'bank.partner_send_address_not_ready');
  await expect(unsaved).toContainText('This address is not in your address book for USDT.');
  await expect(form.getByTestId('partner-send-quote')).toHaveCount(0);

  await fill(form, { network: 'base', address: state().ethereum, amount: '5' });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  await expect(form.getByTestId('partner-send-refused')).toContainText('This address is saved for another network, not TEST Base.');

  await fill(form, { network: 'base', address: state().base, amount: String(start + 1) });
  await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
  const over = form.getByTestId('partner-send-refused');
  await expect(over).toHaveAttribute('data-code', 'bank.partner_send_over_withdrawable');
  await expect(over).toContainText(`${start} USDT`);

  await setPartner(who, { fee: 'unknown' }, { session });
  try {
    await fill(form, { network: 'base', address: state().base, amount: '5' });
    await form.getByRole('button', { name: 'Get the fee', exact: true }).click();
    const unknown = form.getByTestId('partner-send-quote');
    await expect(unknown).toHaveAttribute('data-fee', '');
    await expect(unknown.locator('[data-cell="fee"]')).toHaveText(`not known: ${PARTNER_BANK} has not said its fee`);
    await expect(form.getByRole('button', { name: 'Withdraw 5 USDT', exact: true })).toBeDisabled();
  } finally {
    await setPartner(who, { fee: 'known' }, { session });
  }
  expect(sendMoves(await partnerBookMoves(session.userId))).toHaveLength(sentBefore);
  expect(Number(await partnerMainBalance(session.userId))).toBe(start);

  const laptop = await sendOnce(page, session.userId, { network: 'base', networkLabel: 'TEST Base', amount: '25', before: sentBefore });
  expect(Number(await partnerMainBalance(session.userId))).toBe(start - 25 - Number(PARTNER_FEE));

  // Phone: the same form fits and sends once.
  await page.setViewportSize(PHONE);
  const phone = await sendOnce(page, session.userId, {
    network: 'ethereum',
    networkLabel: 'TEST Ethereum',
    amount: '10',
    before: sentBefore + 2,
  });
  expect(phone.moveId).not.toBe(laptop.moveId);
  expect(Number(await partnerMainBalance(session.userId))).toBe(start - 25 - 10 - 2 * Number(PARTNER_FEE));

  // INTAFACED's ledger holds none of it and posts nothing.
  expect(await session.balances()).toEqual(ledgerStart);
});
