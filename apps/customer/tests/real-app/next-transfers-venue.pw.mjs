// World: book, restart
import { privateKeyToAccount } from 'viem/accounts';
import { test, expect } from './journey.mjs';
import { signIn } from './desk.mjs';
import { CHAIN_ID, TOKEN_USD, TOKEN_USDC, chainBalance, fundOnTestChain, testChain } from './dex.mjs';
import { chainFee, chainTransfers, chainUsd, mineBlocks } from './chain-node.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { nextCode } from './identity-factors.mjs';
import { totp } from './person-door.mjs';
import { installTestWallet, testWalletKey } from './test-wallet.mjs';
import { venueRecord } from './venue.mjs';
import { expectFront, openWallet, openWalletOnMoney } from './next-front.mjs';
import { nextVenue, wallet } from './next-venue.mjs';

const run = nextVenue('transfers', { secondUser: true });
const wait = { timeout: 30_000 };

// Catches crediting a deposit twice on reload or taking the network fee from the wrong end of a withdrawal.
test('move dollars to trading and back once, matching the review to the chain and the exchange', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const { privateKey, owner } = await wallet('BTC-PERP');
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  await signIn(page, run.read().listed, '/verification');
  const auth = await enrolOnAccount(page, totp);
  const before = await chainUsd(owner);
  const read = async (path) => (await venueRecord(owner, path)).value;
  const dollars = async () => (await read('/balances')).find((b) => b.asset === 'USDC').free;
  expect(await dollars()).toBe('1000');
  const open = async (total) => {
    await page.goto('/money');
    await expectFront(page, 'next');
    await openWalletOnMoney(page);
    await expect(page.getByRole('radiogroup', { name: 'From' })).toBeVisible(wait);
    const { equity, withdrawable } = await read('/account-summary');
    const show = (n) => '$' + BigInt(n).toLocaleString('en-US') + '.00';
    expect(show(equity)).toBe(total);
    await expect(page.getByRole('button', { name: /^Free in trading/ }).getByText(/^\$/)).toHaveText(show(withdrawable), wait);
  };
  const receipt = async (lead, expected, fee) => {
    const panel = page.getByRole('region', { name: 'Move, send, add' });
    await expect(panel.getByRole('heading', { name: lead, exact: true })).toBeVisible({ timeout: 60_000 });
    const fact = (name) => panel.getByText(name, { exact: true }).locator('..').locator('b');
    await expect(fact('Arrived')).toHaveText(expected);
    // The network's own fee is named once our list has its receipt. The open page reads that list again by itself.
    await expect(fact('Fee')).toHaveText(fee, { timeout: 60_000 });
    await panel.getByRole('button', { name: 'Back', exact: true }).click();
    await expect(panel.getByRole('tab', { name: /^(Move|Withdraw)$/ })).toBeVisible(wait);
  };
  const move = async (inbound) => {
    const select = (name, where) =>
      page.getByRole('radiogroup', { name, exact: true }).getByRole('radio', { name: where, exact: true }).click(wait);
    await select('From', inbound ? 'Your wallet' : 'Trading');
    await select('To', inbound ? 'Trading' : 'Your wallet');
    await page.getByRole('textbox', { name: /^Amount/ }).fill(inbound ? '25' : '11');
    await page.getByRole('button', { name: /^Review\b/ }).click(wait);
    await expect(page.getByRole('heading', { name: inbound ? 'Move to trading' : 'Withdraw to your wallet' })).toBeVisible(wait);
    const arrives = page.getByText('Arrives', { exact: true }).locator('..');
    await expect(arrives).toContainText(inbound ? '$25.00' : '$9.75', wait);
    const hold = page.getByRole('button', { name: inbound ? /^Hold to move \$25\.00/ : /^Hold to withdraw \$11\.00/ });
    for (const risk of await page.getByRole('checkbox').all()) await risk.check();
    await expect(hold).toBeEnabled(wait);
    await hold.click({ delay: 1200 });
  };
  await open('$1,000.00');
  await move(true);
  const sent = browserWallet.sends;
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  const transfers = await chainTransfers(sent[0].hash);
  expect(transfers).toMatchObject([{ token: TOKEN_USD.address, value: 25_000_000n }]);
  await expect.poll(dollars, { timeout: 60_000 }).toBe('1025');
  const credited = async () =>
    expect(await read('/deposits')).toMatchObject([{ asset: 'USDC', amount: '25', status: 'credited', txHash: sent[0].hash }]);
  await credited();
  expect(await chainUsd(owner)).toBe(before - 25_000_000n);
  await receipt('Arrived in trading', '$25.00', `${await chainFee(owner, sent[0].hash)} ETH`);
  await open('$1,025.00');
  await move(false);
  const code = page.getByRole('textbox', { name: 'The six digits from your authenticator' });
  await expect(code).toBeVisible(wait);
  await code.fill((await nextCode(totp, auth.secret, auth.step)).code);
  await page.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect.poll(dollars, { timeout: 60_000 }).toBe('1014');
  await expect.poll(() => chainUsd(owner), { timeout: 60_000 }).toBe(before - 25_000_000n + 9_750_000n);
  await receipt('Arrived in your wallet', '$9.75', '$1.25');
  await open('$1,014.00');
  await credited();
  expect(sent).toHaveLength(1);
  expect(await dollars()).toBe('1014');
});

// Catches a reviewed recipient or a fractional dollar changing between the address check and the signed transfer.
test('send dollars to the checked address once and reconcile both wallets on the chain', async ({ page }) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(30_000);
  // The withdrawal customer enrolled an authenticator. Give this second wallet its own customer.
  const { other: sender } = run.read();
  const privateKey = testWalletKey();
  const owner = privateKeyToAccount(privateKey).address.toLowerCase();
  const friend = privateKeyToAccount(testWalletKey()).address.toLowerCase();
  // Hold a second TEST contract with the same symbol. Its units can neither fund this transfer nor leave with it.
  fundOnTestChain(owner, 'usdc');
  const other = (address) => chainBalance(TOKEN_USDC.address, address);
  expect(await other(owner)).toBe(25_000_000n);
  fundOnTestChain(owner, 'venue');
  const browserWallet = await installTestWallet(page, { privateKey, chainId: CHAIN_ID, rpcUrl: testChain().gateUrl });
  const balance = chainUsd;
  const before = await balance(owner);
  expect(await balance(friend)).toBe(0n);
  await signIn(page, sender, '/verification');
  await page.goto('/money');
  await expectFront(page, 'next');
  const button = (name) => page.getByRole('button', { name });
  await openWallet(page);
  await page.getByRole('tab', { name: 'Send', exact: true }).click(wait);
  const to = page.getByRole('textbox', { name: 'To', exact: true });
  await to.fill(friend);
  await expect(to).toBeHidden();
  const amount = page.getByRole('textbox', { name: /^Amount/ });
  await expect(amount).toBeFocused();
  await amount.fill('4.27');
  await expect(page.getByText('Dollars in your wallet', { exact: true }).locator('..')).toContainText('$100.00', wait);
  await button(/^Review\b/).click(wait);
  await expect(page.getByRole('heading', { name: 'Send to this address' })).toBeVisible(wait);
  await expect(page.getByText(new RegExp('^' + friend + '$', 'i'))).toBeVisible();
  const projection = page.getByText('Dollars in your wallet', { exact: true }).locator('..').locator('b');
  await expect(projection).toHaveText(/^\$100\.00\s*(?:→\s*)?\$95\.73$/);
  const hold = button(/^Hold to send \$4\.27/);
  const four = page.getByRole('textbox', { name: /last four|last 4/i });
  await expect(four).toBeVisible(wait);
  await expect(hold).toBeDisabled();
  await four.fill(friend.slice(-4));
  for (const risk of await page.getByRole('checkbox').all()) await risk.check();
  await expect(hold).toBeEnabled(wait);
  expect(browserWallet.sends).toHaveLength(0);
  await hold.click({ delay: 1200 });
  await expect.poll(() => browserWallet.sends[0]?.hash, wait).toBeTruthy();
  await mineBlocks(2);
  expect(await chainTransfers(browserWallet.sends[0].hash)).toEqual([{ token: TOKEN_USD.address, to: friend, value: 4_270_000n }]);
  const receipt = page.getByRole('region', { name: 'Move, send, add' });
  await expect(receipt.getByRole('heading', { name: `${friend.slice(0, 6)}…${friend.slice(-4)} received` })).toBeVisible({
    timeout: 60_000,
  });
  await expect(receipt.getByText('Arrived', { exact: true }).locator('..').locator('strong')).toHaveText('$4.27');
  await page.reload();
  await expectFront(page, 'next');
  expect(await balance(owner)).toBe(before - 4_270_000n);
  expect(await balance(friend)).toBe(4_270_000n);
  expect(await other(owner)).toBe(25_000_000n);
  expect(await other(friend)).toBe(0n);
  expect(browserWallet.sends).toHaveLength(1);

  // Catches: a sliver of the recent address at the card's lower edge (#18179). A clipped button still passes toBeVisible.
  const card = page.getByRole('region', { name: 'Send money', exact: true });
  const address = new RegExp(`${friend.slice(0, 6)}…${friend.slice(-4)}`, 'i');
  const recent = card.getByRole('button', { name: address });
  await expect(recent).toBeInViewport({ ...wait, ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 720 });
  const heading = card.getByRole('button', { name: 'Send money', exact: true });
  await expect(heading).toBeInViewport({ ratio: 1 });
  if (await recent.isVisible()) await expect(recent).toBeInViewport({ ratio: 1 });
  // Nothing of theirs lies in Spending, so it takes no room here (#22566), and what comes next is the months.
  await expect(page.getByRole('region', { name: 'Spending', exact: true })).toHaveCount(0);
  const { y, height } = await card.boundingBox();
  expect(y + height).toBeLessThanOrEqual((await page.getByRole('region', { name: 'Month by month', exact: true }).boundingBox()).y);
  await heading.click();
  await expect(receipt.getByRole('button', { name: address })).toBeInViewport({ ratio: 1 });

  // Catches: one more part beside the form in half a window leaves the form 11 px high, and prints the parts over each other (#22159).
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.getByRole('tab', { name: /^(Move|Withdraw)$/ }).click();
  await expect.poll(async () => (await receipt.boundingBox()).height, wait).toBeGreaterThan(300);
  await expect(amount).toBeInViewport({ ratio: 1 });
  const parts = receipt.locator('xpath=following-sibling::*');
  await expect(parts.nth(1)).toBeVisible(wait);
  // A part that has just come rises 14 px into its place and lies over its neighbour meanwhile (#22631). Only where they come to rest counts.
  const over = () =>
    parts.evaluateAll((all) => {
      if (all.some((part) => part.getAnimations({ subtree: true }).some((a) => a.animationName === 'rise'))) return 'still rising';
      const boxes = all.map((part) => part.getBoundingClientRect()).filter((box) => box.height);
      return (
        boxes.slice(1).filter((box, i) => box.top < boxes[i].bottom).length +
        all.filter((part) => part.scrollHeight > part.clientHeight + 1).length
      );
    });
  await expect.poll(over, wait).toBe(0);
  // PROOF ONLY, never merged: what the old measurement and the new one say in every frame after the press.
  for (let n = 0; n < 8; n++) {
    await page.getByRole('tab', { name: 'Send', exact: true }).click();
    await expect.poll(over, wait).not.toBe('still rising');
    await page.getByRole('tab', { name: /^(Move|Withdraw)$/ }).click({ noWaitAfter: true });
    const seen = await receipt.evaluate(async (card) => {
      const out = {};
      for (const end = performance.now() + 1500; performance.now() < end;) {
        const all = [...card.parentElement.children].slice([...card.parentElement.children].indexOf(card) + 1);
        const rising = all.some((p) => p.getAnimations({ subtree: true }).some((a) => a.animationName === 'rise'));
        const b = all.map((p) => p.getBoundingClientRect()).filter((x) => x.height);
        const raw = b.slice(1).filter((x, i) => x.top < b[i].bottom).length + all.filter((p) => p.scrollHeight > p.clientHeight + 1).length;
        const key = `${rising ? 'rising' : 'at rest'}, old count ${raw}`;
        out[key] = (out[key] ?? 0) + 1;
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out;
    });
    console.log('PROOF frames', JSON.stringify(seen));
  }
  await page.addStyleTag({ content: '.money .hand > :last-child { margin-top: -30px !important; }' });
  await expect.poll(over, wait).not.toBe('still rising');
  console.log('PROOF planted overlap, new count', await over());
  await expect.poll(over, { timeout: 5_000 }).not.toBe(0);

  // Catches: Month by month drawn over Savings and Get paid (#22221). They share one line, and this stack runs neither room, so the front door names
  // one here. The sum above is taller than any we saw, because nobody has Spending in this stack and that leaves more room.
  await page.route('**/api/rooms', (route) => route.fulfill({ json: { rooms: [{ name: 'get-paid' }], away: [] } }));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  const place = page.getByRole('region', { name: 'Get paid', exact: true });
  await expect(place).toBeVisible(wait);
  await page.addStyleTag({ content: '.money .m-spend { min-height: 225px; }' });
  const months = page.getByRole('region', { name: 'Month by month', exact: true });
  const free = async () => {
    const [above, below] = [await place.boundingBox(), await months.boundingBox()];
    return below.y - above.y - above.height;
  };
  await expect.poll(free, wait).toBeGreaterThanOrEqual(0);
});
