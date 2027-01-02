// World: restart, stack, book
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { getAddress, isAddress } from 'viem';
import { test, expect } from './journey.mjs';
import { api, nextMailedCode, restartService } from './stack.mjs';
import { device, recorded } from './embedded-wallet.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';
import { venueForThisFile, venueRecord } from './venue.mjs';
import { expectFront } from './next-front.mjs';

const wait = { timeout: 30_000 };
const setting = (changes = {}) => restartService('identity', changes);
test.describe.configure({ mode: 'default', timeout: 300_000 });
test.use({ baseURL: PASSKEY_ORIGIN });
venueForThisFile(test);
test.beforeAll(async () => {
  await setting();
});
test.afterAll(async () => {
  await restartService('identity');
});

const button = (page, name) => page.getByRole('button', { name, exact: true });
const field = (page, name) => page.getByLabel(name, { exact: true });
const alert = (page) => page.getByRole('alert');
const open = (page) => button(page, 'Create account').click(wait);
const yes = (page, name) => page.getByRole('radio', { name, exact: true });
async function begin(page) {
  const email = 'next' + randomBytes(7).toString('hex') + '@local-test.invalid';
  const password = 'TEST-' + randomBytes(12).toString('hex') + '-9a';
  await page.goto('/register');
  await expectFront(page, 'next');
  await field(page, 'Email').fill(email);
  await button(page, 'Send code').click(wait);
  await expect(page.getByText(/We sent a code to/)).toContainText(email, wait);
  await field(page, '6-digit code').fill(await nextMailedCode(email));
  await expect(page.getByRole('heading', { name: 'About you' })).toBeVisible(wait);
  await expect(page.getByText(/We check your name and country before your first trade/)).toContainText('No ID upload or selfie required.');
  await field(page, 'Full legal name').fill('TEST Person');
  await field(page, 'Birth date · DDMMYYYY').fill('01051990');
  await field(page, 'Nationality').selectOption('DE');
  await field(page, 'Country of residence').selectOption('DE');
  await page.getByRole('button', { name: 'Choose a password', exact: true }).click();
  await field(page, 'Choose a password').fill(password);
  return { email, password };
}
async function refused(page, code, reason) {
  const answer = page.waitForResponse((r) => r.url().includes('auth.signUpFinish'));
  await open(page);
  const reply = await answer;
  expect(reply.ok()).toBe(false);
  const { error } = await reply.json();
  expect(error?.data?.intafacedCode ?? error?.data?.cause?.code ?? error?.data?.code).toBe(code);
  await expect(alert(page)).toContainText(reason, wait);
  expect((await page.context().cookies()).some((c) => c.name === 'ifc_rt')).toBe(false);
  await expect(button(page, 'Create account')).toBeEnabled(wait);
}

// Catches substituting a default answer, ignoring a province or treating an unread list as permission to register.
test('J-identity-01 #9 province and US status must be answered and checked before the first account exists', async ({ page }) => {
  await begin(page);
  for (const name of ['Yes', 'No']) await expect(yes(page, name)).not.toBeChecked();
  const country = field(page, 'Country of residence');
  await country.selectOption('CA');
  const province = field(page, 'Province');
  await open(page);
  await expect(alert(page)).toContainText('Choose the province');
  await province.selectOption({ label: 'Ontario' });
  await open(page);
  await expect(alert(page)).toContainText('Select Yes or No for US person status.');
  await yes(page, 'No').check();
  await refused(page, 'identity.region_blocked', /Ontario, Canada is not served/);
  await province.selectOption({ label: 'Quebec' });
  await yes(page, 'Yes').check();
  await refused(page, 'identity.us_person_blocked', /You selected Yes.*can.t open accounts for US persons/);
  await yes(page, 'No').check();
  await setting({ LOCAL_STACK_IDENTITY_SCREENING: 'unset' });
  try {
    await refused(page, 'identity.screening_unset', /Country checks are unavailable. No account was created/);
  } finally {
    await setting();
  }
  // The same address and proof still open the account exactly once when the submitted facts are permitted.
  await open(page);
  await expect(button(page, 'Create a wallet')).toBeVisible(wait);
  expect((await page.context().cookies()).some((c) => c.name === 'ifc_rt')).toBe(true);
});

// Catches a warning hidden when the owner has no list, or a rejected password creating an account anyway.
test('J-identity-01 #2 a missing list is visible and a short or listed password cannot create the account', async ({ page, browser }) => {
  await setting({ LOCAL_STACK_IDENTITY_BREACH_LIST: 'off' });
  const other = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    const before = await other.newPage();
    await begin(before);
    await expect(before.getByText(/can.t check for stolen passwords right now/)).toBeVisible(wait);
  } finally {
    await other.close();
    await setting();
  }
  const who = await begin(page);
  await yes(page, 'No').check();
  const password = field(page, 'Choose a password');
  await expect(page.getByText('Use at least 12 characters.', { exact: true })).toBeVisible(wait);
  await password.fill('short');
  await open(page);
  await expect(alert(page)).toContainText('12 characters');
  await password.fill('TEST-breached-password-0001');
  await refused(page, 'auth.password_breached', /data breach/);
  await password.fill(who.password);
  await open(page);
  await expect(button(page, 'Create a wallet')).toBeVisible(wait);
});

// Catches the browser showing one address and the provider keeping another or making a second wallet on replay.
test('J-wallet-22 #2 the sign-up passkey opens the recorded wallet and replaying creation keeps it', async ({ page }) => {
  const auth = await device(page);
  const who = await begin(page);
  await yes(page, 'No').check();
  const created = page.waitForResponse((r) => r.url().includes('auth.signUpFinish'));
  await open(page);
  const answer = await created;
  expect(answer.ok()).toBe(true);
  const userId = (await answer.json()).result.data.userId;
  await button(page, 'Create a wallet').click(wait);
  const sheet = page.getByRole('dialog', { name: /^(Set up your wallet|Your wallet)$/ });
  await expect(sheet).toContainText('Create a passkey to open your wallet.', wait);
  await expect(sheet).toContainText('No recovery words to save.', wait);
  await expect(sheet).toContainText('Confirm with your fingerprint, face or device PIN.', wait);
  await button(sheet, 'Create wallet').click(wait);
  const address = sheet.getByText(/^0x[0-9a-f]{40}$/i);
  await expect(address).toBeVisible(wait);
  await expect(sheet).not.toContainText(/\bTEST\b|seed phrase|recovery phrase|write down these words/i);
  await expect(sheet.getByRole('textbox')).toHaveCount(0);
  const onDevice = await auth.held();
  expect(onDevice.length).toBe(1);
  const client = await api(who);
  expect(client.userId).toBe(userId);
  const { wallet } = await recorded(who);
  expect(Object.keys(wallet).sort()).toEqual([
    'address',
    'createdAt',
    'credentialId',
    'holdsKey',
    'idempotencyKey',
    'provider',
    'providerWalletId',
    'test',
  ]);
  // The page uses lower case and the provider can use a checksum. Check both encodings before comparing all 20 bytes.
  const shown = await address.innerText();
  expect(isAddress(shown) && isAddress(wallet.address)).toBe(true);
  expect({ ...wallet, address: getAddress(wallet.address) }).toEqual({
    address: getAddress(shown),
    providerWalletId: expect.stringMatching(/^testw_[0-9a-f]{24}$/),
    provider: 'test',
    idempotencyKey: 'wallet:embedded:' + userId,
    createdAt: expect.any(String),
    test: true,
    // The public id of the passkey on this very device. Another one here would offer them a passkey that doesn't open their wallet.
    credentialId: Buffer.from(onDevice[0].credentialId, 'base64').toString('base64url'),
    holdsKey: false,
  });
  for (const path of ['/agents', '/open-orders', '/deposits']) expect((await venueRecord(wallet.address, path)).value).toEqual([]);
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const passkey = {
    credentialId: 'cmVwbGF5ZWQ',
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    algorithm: -7,
  };
  const replay = () => client.post('/api/protocol/trpc/embeddedWallet.create', { passkey });
  for (const reply of await Promise.all([replay(), replay()])) {
    expect(reply.status).toBe(200);
    expect(reply.body.result.data.created).toBe(false);
    expect(reply.body.result.data.wallet).toEqual(wallet);
  }
  expect((await recorded(who)).wallet).toEqual(wallet);
  expect((await auth.held()).length).toBe(1);
});
