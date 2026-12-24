// World: book, restart
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID, TOKEN_USD, fundOnTestChain, testChain } from './dex.mjs';
import { chainTransfers, chainUsd } from './chain-node.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { installTestWallet } from './test-wallet.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { expectFront, openWallet, walletPress } from './next-front.mjs';
import { api, toUnits } from './stack.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('pending');
const wait = { timeout: 45000 };
// Catches a wallet signing before verification or a delayed withdrawal paying a second time after a repeated delivery.
test('J-cex-spot-01 #12 one signed withdrawal from verification through pending, redelivery and arrival', async ({ page }) => {
  test.setTimeout(320000);
  page.setDefaultTimeout(30000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const route = (await testVenue('/venue')).body.deposit;
  fundOnTestChain(route.address, 'venue');
  const connected = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, run.read().listed, '/verification');
  const auth = await enrolOnAccount(page, totp);
  // The new session signed in with a second factor but has not approved this withdrawal.
  const login = await nextCode(totp, auth.secret, auth.step);
  const customer = await api(run.read().listed, { totpCode: login.code });
  const before = await chainUsd(owner);
  const read = async (path, params) => (await venueRecord(owner, path, params)).value;
  const free = async () => toUnits((await read('/balances')).find((b) => b.asset === 'USDC').free);
  const start = await free();
  const amount = toUnits('10'),
    fee = toUnits('1'),
    network = toUnits('0.25');
  const paid = (amount - network) / 10n ** 12n;
  const hold = async (withdrawalsHeld) =>
    expect((await testVenue('/test/switches', { withdrawalsHeld })).body.withdrawalsHeld).toBe(withdrawalsHeld);
  await page.goto('/money');
  await expectFront(page, 'next');
  const connect = walletPress(page);
  const ready = page.getByRole('radiogroup', { name: 'From' });
  await expect(ready.or(connect).first()).toBeVisible(wait);
  if (await connect.isVisible()) await openWallet(page);
  const select = (name, where) =>
    page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click(wait);
  await select('From', 'Trading');
  await select('To', 'Your wallet');
  const panel = page.getByRole('region', { name: 'Move, send, add' });
  const fact = (name) => panel.getByText(name, { exact: true }).locator('..');
  // The amount signed at the exchange is 10. Another dollar pays the venue, 25 cents come out on the network.
  await page.getByRole('textbox', { name: /^Amount/ }).fill('11');
  await page.getByRole('button', { name: /^Review\b/ }).click();
  await expect(panel.getByRole('heading', { name: 'Withdraw to your wallet' })).toBeVisible(wait);
  await expect(fact('Arrives')).toContainText('$9.75');
  await expect(fact('Costs')).toContainText('$1.25');
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  const yes = page.getByRole('button', { name: /^Hold to move \$11\.00/ });
  await expect(yes).toBeEnabled(wait);
  const signed = () => connected.requests.filter((r) => r.method === 'eth_signTypedData_v4').length;
  const asked = signed(),
    sends = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/venue/submit') && r.method() === 'POST') sends.push(r);
  });
  await hold(true);
  const expected = start - amount - fee;
  let nonce;
  const record = async (status) => {
    await expect.poll(async () => (await read('/withdrawal', { nonce }))?.status, wait).toBe(status);
    const w = await read('/withdrawal', { nonce });
    expect(w).toMatchObject({ status, asset: 'USDC', destination: owner, fee: { known: true }, networkFee: { known: true } });
    expect([w.amount, w.fee.value, w.networkFee.value].map(toUnits)).toEqual([amount, fee, network]);
    expect(await free()).toBe(expected);
    expect(sends.length).toBe(1);
    expect(signed()).toBe(asked + 1);
    return w;
  };
  try {
    await yes.click({ delay: 1200 });
    const code = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
    await expect(code).toBeVisible(wait);
    const refused = await customer.post('/api/v1/venue/prepare', {
      owner,
      signer: { role: 'owner', address: owner },
      intent: {
        kind: 'withdraw',
        asset: 'USDC',
        amount: '10',
        destination: owner,
        withdrawalKey: 'withdraw:' + owner + ':pending-before-code',
      },
    });
    expect(refused.status).toBe(403);
    expect(refused.body.intafacedCode).toBe('identity.step_up_required');
    expect(signed()).toBe(asked);
    expect(sends.length).toBe(0);
    expect(await free()).toBe(start);
    const prepared = page.waitForResponse(
      (r) =>
        r.url().endsWith('/venue/prepare') &&
        r.ok() &&
        r.request().method() === 'POST' &&
        r.request().postDataJSON().intent?.kind === 'withdraw',
    );
    const submitted = page.waitForResponse((r) => r.url().endsWith('/venue/submit') && r.request().method() === 'POST');
    await code.fill((await nextCode(totp, auth.secret, login.step)).code);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    const withdrawal = await prepared;
    expect(withdrawal.request().postDataJSON().owner === owner).toBe(true);
    nonce = (await withdrawal.json()).prepared.nonce;
    const accepted = await submitted;
    expect(accepted.ok()).toBe(true);
    expect((await accepted.json()).outcome.accepted).toBe(true);
    expect(Boolean(nonce)).toBe(true);
    await expect(panel.getByRole('heading', { name: 'Should arrive in your wallet' })).toBeVisible(wait);
    await expect(panel).toContainText('$9.75');
    await expect(panel).toContainText('$1.25');
    await record('pending');
    expect(await chainUsd(owner)).toBe(before);
    const reply = await page.request.fetch(sends[0]);
    expect(reply.ok()).toBe(true);
    expect((await reply.json()).outcome.accepted).toBe(true);
    await record('pending');
    await page.reload();
    await expectFront(page, 'next');
    await expect(panel.getByRole('heading', { name: 'Should arrive in your wallet' })).toBeVisible(wait);
    await record('pending');
    expect(await chainUsd(owner)).toBe(before);
  } finally {
    await hold(false);
  }
  await expect(panel.getByRole('heading', { name: 'Arrived in your wallet' })).toBeVisible(wait);
  await expect(fact('Arrived')).toContainText('$9.75');
  await expect(fact('Fee')).toContainText('$1.25');
  const done = await record('done');
  const chainBalance = await chainUsd(owner);
  expect(chainBalance + paid).toBe(before + paid);
  expect(await chainTransfers(done.txHash)).toMatchObject([{ token: TOKEN_USD.address, value: paid }]);
});
