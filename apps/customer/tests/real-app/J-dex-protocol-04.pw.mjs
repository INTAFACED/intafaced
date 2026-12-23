// World: gates, stack
import { test, expect } from './journey.mjs';
import { chooseSendToken } from './wallet-page.mjs';
import { TOKEN_A, UNBUILT, connectWallet, dexRun, walletSection } from './dex.mjs';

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
