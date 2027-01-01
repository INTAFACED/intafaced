// World: book, restart
import { test, expect } from './journey.mjs';
import { partnerMainBalance, partnerBookMoves, holdAtPartner, fundAtPartner } from './partner.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { CHAIN_ID, TOKEN_USD, fundOnTestChain, testChain } from './dex.mjs';
import { privateKeyToAccount } from 'viem/accounts';
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { chainRpc, chainTransfers, chainUsd, mineBlocks } from './chain-node.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { venueForThisFile, venueRecord } from './venue.mjs';
import { expectFront, wholeCents, openWalletOnMoney } from './next-front.mjs';
import { toUnits, api, restartService } from './stack.mjs';

venueForThisFile(test);
const wait = { timeout: 30_000 };
// Catches a transfer being credited twice on reload, skipping the second signature or losing the partner debit.
test('J-derivatives-25 #2 one reviewed move from Spending through the wallet to trading reconciles with all three sources', async ({
  page,
}) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const who = await signUp(page, 'spend');
  await verify(page, who);
  const session = await api(who);
  const user = session.userId;
  await holdAtPartner(who);
  await fundAtPartner(who, 'in-' + who.handle, 'USDC', '1000');
  const partner = () => partnerMainBalance(user, 'USDC');
  const free = toUnits(await partner());
  expect(free).toBe(toUnits('1000'));
  const ledger = await session.balances();
  const moves = await partnerBookMoves(user);
  await restartService('trade', { LOCAL_STACK_USER_VENUE: 'on' });
  const privateKey = testWalletKey();
  const owner = privateKeyToAccount(privateKey).address.toLowerCase();
  fundOnTestChain(owner, 'venue');
  const walletInPage = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, who, '/verification');
  const read = async (path) => (await venueRecord(owner, path)).value;
  const trading = async () => toUnits((await read('/balances')).find((b) => b.asset === 'USDC')?.free ?? '0');
  const auth = await enrolOnAccount(page, totp);
  const initial = await chainUsd(owner);
  expect(await trading()).toBe(0n);
  const panel = page.getByRole('region', { name: 'Move, send, add' });
  const select = (name, where) =>
    panel.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click();
  const connect = async () => {
    await page.goto('/money');
    await expectFront(page, 'next');
    await openWalletOnMoney(page);
    await expect(panel.getByRole('radiogroup', { name: 'From' })).toBeVisible(wait);
  };
  const cash = (exact) => {
    const n = exact + toUnits('0.005');
    return '$' + (n / toUnits('1')).toLocaleString('en-US') + '.' + String((n / toUnits('0.01')) % 100n).padStart(2, '0');
  };
  // Wallet includes the native coin. Read its balance again after gas has been paid.
  const walletValue = async () => {
    const wei = BigInt(await chainRpc('eth_getBalance', [owner, 'latest']));
    const eth = (await read('/markets')).find((m) => m.symbol === 'ETH-PERP');
    expect(eth.mark.known).toBe(true);
    return initial * 10n ** 12n + (wei * toUnits(eth.mark.value)) / toUnits('1');
  };
  const money = page.getByRole('region', { name: 'Everything you have', exact: true });
  const spend = page.getByRole('region', { name: 'You can spend', exact: true });
  const parts = async () => {
    const value = await walletValue();
    await expect(money.locator('strong')).toHaveText(cash(free + value), wait);
    await expect(money.getByRole('button', { name: /^Spending/ })).toContainText(cash(toUnits(await partner())), wait);
    // The parts come to the total above them, so this one is its worth to the nearest cent, and never more than that is promised: what can be spent is its dollars alone.
    await expect(money.getByRole('button', { name: /^Your wallet/ }).getByText(/^\$/)).toHaveText(cash(value), wait);
    await expect(spend).toContainText(`${cash(toUnits(await partner()))} in Spending, ${cash(initial * 10n ** 12n)} in your wallet`, wait);
  };
  await connect();
  await parts();
  await select('From', 'Spending');
  await select('To', 'Trading');
  await panel.getByRole('textbox', { name: /^Amount/ }).fill('600');
  await panel.getByRole('button', { name: /^Review\b/ }).click();
  await expect(panel.getByRole('heading', { name: 'Move to trading' })).toBeVisible(wait);
  await expect(panel).toContainText('It leaves Spending');
  await expect(panel).toContainText('It arrives in your wallet');
  await expect(panel).toContainText('It arrives in trading');
  const fact = (name) => panel.getByText(name, { exact: true }).locator('..');
  await expect(fact('Arrives')).toContainText('$600.00');
  await expect(fact('Fee')).toContainText('The network’s own');
  expect(await partnerBookMoves(user)).toEqual(moves);
  expect(walletInPage.sends.length).toBe(0);
  for (const box of await panel.getByRole('checkbox').all()) await box.check();
  // The wallet handles the second leg as soon as the partner pays it. Read the chain at that handoff, before the signed deposit can leave.
  let inWallet;
  walletInPage.beforeNextSend(
    () => true,
    async () => {
      inWallet = await chainUsd(owner);
    },
  );
  const transfers = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('ownMoves.toWallet')) transfers.push(r);
  });
  await panel.getByRole('button', { name: /^Hold to move \$600\.00/ }).click({ delay: 1200 });
  const code = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
  await expect(code).toBeVisible(wait);
  expect(transfers.length).toBe(1);
  const challenge = await transfers[0].response();
  expect(challenge.ok()).toBe(false);
  expect(JSON.stringify(await challenge.json()).includes('bank.step_up_')).toBe(true);
  expect(await partnerBookMoves(user)).toEqual(moves);
  expect(toUnits(await partner())).toBe(free);
  expect(await chainUsd(owner)).toBe(initial);
  expect(walletInPage.sends.length).toBe(0);
  const first = await nextCode(totp, auth.secret, auth.step);
  await code.fill(first.code);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(async () => toUnits(await partner()), wait).toBe(toUnits('400'));
  await expect.poll(() => inWallet, wait).toBe(initial + 600_000_000n);
  await expect.poll(() => walletInPage.sends.length, wait).toBe(1);
  await mineBlocks(2);
  await expect.poll(trading, { timeout: 60_000 }).toBe(toUnits('600'));
  await expect(panel.getByRole('heading', { name: 'Arrived in trading' })).toBeVisible({ timeout: 60_000 });
  await expect(fact('Arrived')).toContainText('$600.00');
  expect(transfers.length).toBe(2);
  const asked = transfers.map((r) => r.postDataJSON());
  expect(!!asked[0].moveId && asked[0].moveId === asked[1].moveId).toBe(true);
  expect(!asked[0].stepUpApprovalId && !!asked[1].stepUpApprovalId).toBe(true);
  expect(!!asked[0].walletSignature && asked[0].walletSignature === asked[1].walletSignature).toBe(true);
  const sent = walletInPage.sends[0];
  const deposited = await chainRpc('eth_getTransactionReceipt', [sent.hash]);
  expect(deposited.status).toBe('0x1');
  expect(deposited.from.toLowerCase()).toBe(owner);
  expect(await chainTransfers(sent.hash)).toMatchObject([{ token: TOKEN_USD.address, value: 600_000_000n }]);
  const after = await partnerBookMoves(user);
  expect(after).toHaveLength(moves.length + 1);
  expect(toUnits(after.at(-1).amount)).toBe(toUnits('600'));
  const posted = await read('/deposits');
  expect(posted).toMatchObject([{ amount: '600', asset: 'USDC', txHash: sent.hash, status: 'credited' }]);
  const replay = await page.request.fetch(transfers[1]);
  expect(replay.ok()).toBe(true);
  await page.reload();
  await expectFront(page, 'next');
  await expect(panel.getByRole('heading', { name: 'Arrived in trading' })).toBeVisible(wait);
  await expect(fact('Arrived')).toContainText('$600.00');
  await parts();
  const account = await read('/account-summary');
  const withdrawable = toUnits(account.withdrawable);
  const equity = await trading();
  const room = page.getByRole('region', { name: 'Trading', exact: true });
  await expect(room.locator('strong')).toHaveText(cash(equity), wait);
  // This exchange never says whether there is a loan, so the amount ends up under this name. For a moment before that it stands under "Can leave now".
  await expect(room.getByRole('button', { name: /^Exchange limit/ })).toContainText(cash(wholeCents(withdrawable)), wait);
  await expect(money.getByRole('button', { name: /^Free in trading/ })).toContainText(cash(wholeCents(withdrawable)), wait);
  await expect(money.getByRole('button', { name: /^Kept back/ })).toContainText(
    cash(wholeCents(equity + toUnits('0.005')) - wholeCents(withdrawable)),
    wait,
  );
  expect(walletInPage.sends.length).toBe(1);
  expect(await chainUsd(owner)).toBe(initial);
  expect(await trading()).toBe(toUnits('600'));
  expect(toUnits(await partner())).toBe(toUnits('400'));
  expect(await partnerBookMoves(user)).toEqual(after);
  expect(await read('/deposits')).toEqual(posted);
  const later = await api(who, { totpCode: (await nextCode(totp, auth.secret, first.step)).code });
  expect(await later.balances()).toEqual(ledger);
});
