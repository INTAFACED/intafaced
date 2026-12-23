// World: gates, stack
import path from 'node:path';
import { test, expect } from './journey.mjs';
import { chooseSendToken, openBrowserWallet } from './wallet-page.mjs';
import { TOKEN_A, UNBUILT, connectWallet, dexRun, walletSection } from './dex.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { addAuthenticator, nextCode } from './identity-factors.mjs';
import { ROOT, fund, mailedLines, tool } from './stack.mjs';
import { usePassword } from './way-in.mjs';

// J-dex-protocol-04, in the running app (docs/roadmap/journeys.json): send and receive tokens. One test per step, titled
// "J-dex-protocol-04 #<n>", run in order with one TEST wallet holding TEST tokens. Transfers are signed by the person's
// own wallet; nothing posts to the ledger. With no node the room shows rail.crypto.
// The journey runs on the stack's LOCAL TEST chain (dex.mjs ON_TEST_CHAIN).
const J = 'J-dex-protocol-04';
const dex = dexRun(J);
const FRIEND = '0x52908400098527886E0F7030069857D2E4169EE7';
// A contract address on the TEST chain: sending to it needs a tick.
const CONTRACT = '0x0000000000000000000000000000000000c0ffee';

test.describe.configure({ mode: 'default' });

const send = (page) => page.getByRole('form', { name: 'Send' });

async function openSend(page) {
  const wallet = await connectWallet(page, dex, { tokens: [TOKEN_A] });
  await walletSection(page, 'Send');
  await expect(send(page)).toBeVisible(UNBUILT);
  return wallet;
}

test(`${J} starts: a TEST wallet with TEST tokens`, async ({ page }) => {
  dex.start();
  await connectWallet(page, dex, { tokens: [TOKEN_A] });
});

test(`${J} #1 opens Send and types a new address: a summary; confirming needs the last four characters; a contract needs a tick; sending to oneself is refused`, async ({
  page,
}) => {
  const wallet = await openSend(page);
  await chooseSendToken(send(page), 'TEST Token A');
  await send(page)
    .getByRole('textbox', { name: /^Amount/ })
    .fill('1');
  await send(page).getByRole('textbox', { name: /^To/ }).fill(FRIEND);
  await send(page).getByRole('button', { name: 'Review' }).click();
  const summary = page.getByRole('dialog', { name: 'Review the send' });
  await expect(summary).toContainText(FRIEND);
  // The summary names who sends, how much of which token, and on which network.
  await expect(summary).toContainText(new RegExp(`From\\s*${wallet.address}`, 'i'));
  await expect(summary).toContainText(/Amount\s*1 TEST Token A/);
  await expect(summary).toContainText(/Network\s*Base Sepolia/);
  const confirm = summary.getByRole('button', { name: 'Send' });
  await expect(confirm).toBeDisabled();
  await summary.getByRole('textbox', { name: /^Last four characters/ }).fill(FRIEND.slice(-4));
  await expect(confirm).toBeEnabled();
  await summary.getByRole('button', { name: 'Back' }).click();

  await send(page).getByRole('textbox', { name: /^To/ }).fill(CONTRACT);
  await send(page).getByRole('button', { name: 'Review' }).click();
  await expect(summary.getByRole('note').filter({ hasText: 'This address is a contract.' })).toBeVisible();
  const tick = summary.getByRole('checkbox', { name: /I know this is a contract/ });
  await expect(tick).not.toBeChecked();
  // The last four alone do not open Send for a contract; the tick does.
  await summary.getByRole('textbox', { name: /^Last four characters/ }).fill(CONTRACT.slice(-4));
  await expect(confirm).toBeDisabled();
  await tick.check();
  await expect(confirm).toBeEnabled();
  await tick.uncheck();
  await expect(confirm).toBeDisabled();
  await summary.getByRole('button', { name: 'Back' }).click();

  await send(page).getByRole('textbox', { name: /^To/ }).fill(wallet.address);
  await send(page).getByRole('button', { name: 'Review' }).click();
  await expect(send(page).getByRole('alert')).toHaveText('You cannot send to your own wallet.');
});

test(`${J} #2 types a name that does not resolve: "Name not resolved" and nothing is sent`, async ({ page }) => {
  const wallet = await openSend(page);
  await send(page).getByRole('textbox', { name: /^To/ }).fill('nobody-here.test');
  await expect(send(page).getByRole('alert')).toHaveText('Name not resolved');
  await expect(send(page).getByRole('button', { name: 'Review' })).toBeDisabled();
  expect(wallet.requests).toHaveLength(0);
});

test(`${J} #9 opens Withdraw from the exchange with a wallet connected: destination and network filled and read-only until Edit; step-up still applies; no wallet: "Connect a wallet to use it"`, async ({
  page,
  browser,
}) => {
  test.setTimeout(360_000);
  // A verified TEST account with an authenticator, TEST USDT, and the connected wallet's own address saved on TEST
  // Ethereum, approved by its emailed link and past its cooling-off (as J-wallet-05 starts), so the send can reach step-up.
  tool('local-test-gates.mjs', 'withdraw-terms');
  const who = await signUp(page, 'dex04');
  await verify(page, who);
  await signIn(page, who);
  const { totp } = await import(path.join(ROOT, 'services/svc-identity/dist/auth/totp.js'));
  const factor = await addAuthenticator(page, totp);
  let step = factor.step;
  const code = async () => {
    const next = await nextCode(totp, factor.secret, step);
    step = next.step;
    return next.code;
  };
  const confirmItsMe = async (on) => {
    const dialog = on.getByRole('dialog', { name: 'Confirm it’s you' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('Authenticator code or recovery code').fill(await code());
    await dialog.getByRole('button', { name: 'Confirm' }).click();
  };
  expect(fund(who.email, 'USDT', '10').tx).toBeTruthy();
  const wallet = await connectWallet(page, dex, { tokens: [TOKEN_A] });

  await page.goto('/uc/withdraw/address');
  const add = page.getByRole('form', { name: 'Add an address' });
  await add.getByRole('textbox', { name: /^Label/ }).fill('TEST my wallet');
  await add.getByRole('combobox', { name: /^Asset/ }).selectOption('USDT');
  await add.getByRole('combobox', { name: /^Network/ }).selectOption('ethereum');
  await add.getByRole('textbox', { name: /^Address/ }).fill(wallet.address);
  await add.getByRole('button', { name: 'Save address' }).click();
  await confirmItsMe(page);
  await expect(page.getByText('TEST my wallet was saved to your address book.')).toBeVisible();
  const seen = mailedLines(who.email, 'withdraw-address-approval').length;
  await page.locator('tbody tr', { hasText: 'TEST my wallet' }).getByRole('button', { name: 'Withdraw to this address' }).click();
  await page.getByTestId('address-use').getByRole('button', { name: 'Email me an approval link' }).click();
  const links = () =>
    mailedLines(who.email, 'withdraw-address-approval').map((line) => `/${/link=(approveAddress\?token=\S+)/.exec(line)?.[1]}`);
  await expect.poll(() => links().length, { timeout: 20_000 }).toBeGreaterThan(seen);
  const other = await browser.newContext();
  try {
    const away = await other.newPage();
    await away.goto(links().at(-1));
    await away.getByRole('link', { name: 'Sign in' }).last().click();
    await usePassword(away);
    await away.fill('input[name=totp]', await code());
    await away.fill('input[name=identifier]', who.email);
    await away.fill('input[name=password]', who.password);
    await away.getByRole('button', { name: /^sign in$/i }).click();
    await expect(away).toHaveURL(/\/approveAddress$/);
    await away.getByTestId('approve-address').getByRole('button', { name: 'Approve' }).click();
    await confirmItsMe(away);
    await expect(away.getByRole('heading', { name: 'Address approved' })).toBeVisible();
  } finally {
    await other.close();
  }
  expect(tool('local-test-stack.mjs', 'age-addresses', who.email, '25')).toContain('1 saved address(es)');

  // With the wallet connected, the destination is the wallet's address and the network the one it is saved on, both
  // read-only until Edit.
  await page.goto('/uc/withdraw?to=wallet');
  const form = page.getByTestId('withdraw-form');
  await form.getByRole('combobox', { name: /^Asset/ }).selectOption('USDT');
  const destination = form.getByRole('textbox', { name: /^Your wallet/ });
  const network = form.getByRole('combobox', { name: /^Network/ });
  await expect(destination).toHaveValue(wallet.address);
  await expect(destination).not.toBeEditable();
  await expect(network).toHaveValue('ethereum');
  await expect(network).toBeDisabled();
  await form.getByRole('button', { name: 'Edit' }).click();
  const edited = form.getByRole('textbox', { name: /^Or enter a new address/ });
  await expect(edited).toHaveValue(wallet.address);
  await expect(edited).toBeEditable();
  await expect(network).toBeEnabled();
  await expect(network).toHaveValue('ethereum');

  // Sending to the wallet is still a withdrawal: it asks the step-up like any other.
  await page.goto('/uc/withdraw?to=wallet');
  await form.getByRole('combobox', { name: /^Asset/ }).selectOption('USDT');
  await expect(destination).toHaveValue(wallet.address);
  await form.getByRole('textbox', { name: /^Amount/ }).fill('1');
  await page.getByRole('button', { name: 'Get the fee' }).click();
  await page.getByRole('button', { name: 'Confirm and send' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm it’s you' })).toContainText('Sending money out needs a fresh confirmation.');
  await page.keyboard.press('Escape');

  // With the wallet disconnected, nothing is filled and the chip says how to use it.
  await page.goto('/wallet');
  await (await openBrowserWallet(page)).getByRole('button', { name: 'Disconnect', exact: true }).click();
  await page.goto('/uc/withdraw?to=wallet');
  await expect(page.getByTestId('withdraw-wallet')).toContainText('Connect a wallet to use it');
  await expect(form.getByRole('textbox', { name: /^Your wallet/ })).toHaveCount(0);
  await expect(form.getByRole('textbox', { name: /^Or enter a new address/ })).toHaveValue('');
});
