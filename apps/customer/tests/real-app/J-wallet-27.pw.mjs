// World: none
import { test, expect } from './journey.mjs';
import { signIn, signUp, verify } from './desk.mjs';
import { journeyState, stackUrl } from './stack.mjs';
import { PASSKEY_ORIGIN, virtualAuthenticator } from './identity-factors.mjs';
import { openRoom, recorded } from './embedded-wallet.mjs';
import { ledgerView } from './venue-door.mjs';
import { chainRpc } from './chain-node.mjs';

// J-wallet-27, in the running app: the person's post-quantum account. One test per step, titled "J-wallet-27 #<n>", run in
// order by one signed-up, verified TEST person whose embedded wallet #1 makes as J-wallet-22 does. The post-quantum keys are
// made on the separate signing page, on the app's `sign.` host, from passkeys that return the WebAuthn PRF extension
// (Chromium's virtual authenticator). The account is a contract on the stack's TEST chain, read here from the node itself.
// Built so far: #1 and #2.
const J = 'J-wallet-27';
const run = journeyState(`${J}-${process.env.JOURNEY_RUN_ID ?? 'local'}`);
const SIGNING_ORIGIN = stackUrl('customer', 'sign.localhost');
const PUBLIC_KEY = /^0x[0-9a-f]{64}$/;
// PqAccount's getters (services/svc-protocol/contracts/pq/PqAccount.sol): owner(), mainKey(), backupKey().
const OWNER = '0x8da5cb5b';
const MAIN_KEY = '0xbb62e0d7';
const BACKUP_KEY = '0x7d729478';

test.describe.configure({ mode: 'default' });
test.use({ baseURL: PASSKEY_ORIGIN });

const account = (page) => page.locator('[data-panel="post-quantum"]');
const passkey = (page, which) => page.locator(`[data-pq-passkey="${which}"]`);
const read = (address, data) => chainRpc('eth_call', [{ to: address, data }, 'latest']);

/** From Security, as the person goes. */
async function openPostQuantum(page) {
  await page.goto('/uc/safe');
  const entry = page.getByRole('region', { name: 'Post-quantum account', exact: true });
  await entry.getByRole('link', { name: 'Post-quantum account', exact: true }).click();
  await expect(page).toHaveURL(/\/uc\/safe\/post-quantum$/);
  await expect(page.getByRole('heading', { name: 'Post-quantum account', exact: true })).toBeVisible();
}

test(`${J} #1 opens Security, then Post-quantum account: what it does in plain words, off until they turn it on, and no message ever asks them to move funds`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // The person and their wallet, made as in J-wallet-22.
  const device = await virtualAuthenticator(page);
  const who = await signUp(page, 'jwallet27');
  await openRoom(page, who);
  await page.getByRole('button', { name: 'Create my wallet', exact: true }).click();
  await expect(page.locator('[data-embedded-address]')).toHaveText(/^0x[0-9a-fA-F]{40}$/, { timeout: 20_000 });
  const { wallet } = await recorded(who);
  const { credentials } = await device.cdp.send('WebAuthn.getCredentials', { authenticatorId: device.authenticatorId });
  await verify(page, who);
  await signIn(page, who);
  run.reset({ who, owner: wallet.address, credential: credentials[0] });

  await openPostQuantum(page);
  await expect(account(page).locator('[data-pq-about] li')).toHaveText([
    'Your trading keeps its speed: orders are signed as they are today.',
    'Moving money out needs a post-quantum signature from your passkey.',
    'It is off until you turn it on.',
    'No banner, message or email ever asks you to move funds. If one does, it is not from us.',
  ]);
  await expect(account(page).locator('[data-pq-status="off"]')).toHaveText('Status: Off');
  await expect(account(page).locator('[data-pq-address]')).toHaveCount(0);
  await stepPicture(page);
});

test(`${J} #2 turns it on with their passkey, then adds their second passkey as the backup: the account's address and both passkeys able to approve; no backup passkey, or one that gives no PRF, is refused naming why`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const { who, owner, credential } = run.read();
  if (!who) throw new Error(`${J} #1 made no person, so this step has no one to act as`);
  const ledger = await ledgerView(who);
  await signIn(page, who);
  await openPostQuantum(page);

  // A device whose passkeys give no PRF: refused by name, and no passkey is added.
  const plain = await virtualAuthenticator(page);
  await page.getByRole('button', { name: 'Turn it on with my passkey', exact: true }).click();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);
  await page.getByRole('button', { name: 'Make my passkey', exact: true }).click();
  await expect(page.getByText('This passkey can’t make a post-quantum key', { exact: true })).toBeVisible();
  await expect(page.getByText('no_prf', { exact: true })).toBeVisible();
  await expect(passkey(page, 'main')).toHaveText('Not added');
  await plain.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: plain.authenticatorId });

  // Their own device's passkey, and Turn it on with no backup: refused naming why, still on the signing page.
  const phone = await virtualAuthenticator(page, 'internal', { prf: true });
  await page.getByRole('button', { name: 'Make my passkey', exact: true }).click();
  await expect(passkey(page, 'main')).toHaveText('Added', { timeout: 60_000 });
  await page.getByRole('button', { name: 'Turn it on', exact: true }).click();
  await expect(page.getByText('Add a backup passkey first', { exact: true })).toBeVisible();
  await expect(page).toHaveURL((url) => url.origin === SIGNING_ORIGIN);

  // Their second passkey, on another device, is the backup.
  await phone.cdp.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId: phone.authenticatorId });
  const second = await virtualAuthenticator(page, 'internal', { prf: true });
  await page.getByRole('button', { name: 'Add my backup passkey', exact: true }).click();
  await expect(passkey(page, 'backup')).toHaveText('Added', { timeout: 60_000 });
  await page.getByRole('link', { name: 'Turn it on', exact: true }).click();

  // Back in the app: their wallet, with its own passkey, approves the two keys.
  await expect(page).toHaveURL((url) => url.origin === PASSKEY_ORIGIN && url.pathname === '/uc/safe/post-quantum');
  await second.cdp.send('WebAuthn.addCredential', { authenticatorId: second.authenticatorId, credential });
  await page.getByRole('button', { name: 'Approve with my wallet', exact: true }).click();
  await expect(account(page).locator('[data-pq-status="on"]')).toHaveText('Status: On', { timeout: 60_000 });

  // The address shown is the person's own contract on the chain, holding exactly the two keys shown as able to approve.
  const address = await account(page).locator('[data-pq-address]').textContent();
  expect(address).toMatch(/^0x[0-9a-fA-F]{40}$/);
  const approvers = account(page).locator('[data-pq-approver]');
  await expect(approvers).toHaveText(['Can approve', 'Can approve']);
  await expect(account(page).getByText('Your passkey', { exact: true })).toBeVisible();
  await expect(account(page).getByText('Your backup passkey', { exact: true })).toBeVisible();
  const keys = await approvers.evaluateAll((all) => all.map((el) => el.getAttribute('data-pq-approver')));
  for (const key of keys) expect(key).toMatch(PUBLIC_KEY);
  expect(keys[0]).not.toBe(keys[1]);
  expect(await read(address, OWNER)).toBe(`0x${owner.slice(2).toLowerCase().padStart(64, '0')}`);
  expect([await read(address, MAIN_KEY), await read(address, BACKUP_KEY)]).toEqual(keys);
  // It is the same account when they come back, and the ledger posted nothing.
  await openPostQuantum(page);
  await expect(account(page).locator('[data-pq-address]')).toHaveText(address);
  await expect(approvers).toHaveText(['Can approve', 'Can approve']);
  expect(await ledgerView(who)).toEqual(ledger);
  await stepPicture(page);
});
