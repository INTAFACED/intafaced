// World: restart
import { randomBytes, randomUUID } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { restartWithSetting, restartService, signOutBrowser, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';
import { device } from './embedded-wallet.mjs';
import { PASSKEY_ORIGIN } from './identity-factors.mjs';

const front = 'LOCAL_STACK_NEXT_FRONT';
const wait = { timeout: 30_000 };
test.use({ baseURL: PASSKEY_ORIGIN });
test.beforeAll(() => {
  restartWithSetting('identity', front, 'everyone');
});
test.afterAll(() => {
  restartWithSetting('identity', front, null);
});
const person = () => {
  const handle = 'pk' + randomBytes(7).toString('hex');
  return { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
};

// Catches signing into the last account on this device instead of the one whose handle was typed.
test('J-identity-02 #4 the passkey added in Account answers only for its owner', async ({ page, browser }) => {
  test.setTimeout(210_000);
  page.setDefaultTimeout(30_000);
  const auth = await device(page);
  const bare = person(),
    who = person();
  const other = await browser.newContext({ baseURL: PASSKEY_ORIGIN });
  try {
    await signUpInBrowser(await other.newPage(), bare);
  } finally {
    await other.close();
  }
  const joined = page.waitForResponse((r) => r.url().includes('auth.signUpFinish')).then(async (r) => (await r.json()).result.data.userId);
  await signUpInBrowser(page, who);
  const userId = await joined;
  expect(Boolean(userId)).toBe(true);
  await page.goto('/uc/account');
  await expectFront(page, 'next');
  await page
    .getByRole('button', { name: /^Add a passkey/ })
    .first()
    .click();
  await page.getByLabel('Call it', { exact: true }).fill('Desk passkey');
  await page.getByRole('button', { name: 'Make my passkey', exact: true }).click();
  await expect(page.getByText('Your passkey is ready.', { exact: true })).toBeVisible(wait);
  expect((await auth.held()).length).toBe(1);
  const used = async () => (await auth.held())[0].signCount;
  const own = (await auth.held())[0].credentialId.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  const prompt = async (identifier) => {
    await page.goto('/login?redirect=/home');
    await expectFront(page, 'next');
    await page.getByLabel('Email, phone or handle', { exact: true }).fill(identifier);
    const reply = page.waitForResponse((r) => r.url().includes('webauthn.authOptions'));
    await page.getByRole('button', { name: 'Passkey', exact: true }).click();
    const options = await reply;
    expect(options.status()).toBe(200);
    const { challenge, allowCredentials } = (await options.json()).result.data;
    expect(Boolean(challenge) && allowCredentials.length > 0).toBe(true);
    return allowCredentials.some((c) => c.id === own);
  };
  const before = await used();
  const answers = [];
  for (const handle of ['absent' + who.handle, bare.handle]) {
    expect(await prompt(handle)).toBe(false);
    const alert = page.getByRole('alert');
    await expect(alert).toBeVisible(wait);
    answers.push(await alert.innerText());
    await expect(page).toHaveURL(/\/login/);
    expect((await page.context().cookies()).some((c) => c.name === 'ifc_rt')).toBe(false);
    expect(await used()).toBe(before);
  }
  expect(answers[0]).toBe(answers[1]);
  const verified = page
    .waitForResponse((r) => r.url().includes('webauthn.authVerify'))
    .then(async (r) => ({ status: r.status(), id: (await r.json()).result.data.userId }));
  expect(await prompt(bare.handle)).toBe(true);
  const reply = await verified;
  expect(reply.status).toBe(200);
  expect(reply.id === userId).toBe(true);
  expect(await used()).toBeGreaterThan(before);
  await expectSignedIn(page, who);
  await page.reload();
  await expectFront(page, 'next');
  await expectSignedIn(page, who);
});
async function password(page, who, value) {
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await page.getByRole('button', { name: 'Password', exact: true }).click(wait);
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(who.handle);
  await page.getByLabel('Password', { exact: true }).fill(value);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
const login = (r) => new URL(r.url()).pathname.endsWith('/auth.login');
const reason = async (res) => {
  const data = (await res.json()).error?.data;
  return { code: data?.intafacedCode ?? data?.cause?.code ?? data?.code, seconds: data?.retryAfterSeconds };
};

// Catches a lock starting one guess early or late, a wrong wait time, or a stale challenge being accepted on another sign-in.
test('J-identity-02 #2 a locked password waits as long as the server says and the browser challenge is single use', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(30_000);
  const who = person();
  await signUpInBrowser(page, who);
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  const alert = page.getByRole('alert');
  for (let attempt = 1; attempt <= 10; attempt++) {
    const answer = page.waitForResponse(login);
    await password(page, who, who.password + '-wrong');
    expect((await reason(await answer)).code).toBe('auth.invalid_credentials');
    await expect(alert).toContainText(/didn.t match/, wait);
  }
  const blocked = page.waitForResponse(login);
  await password(page, who, who.password);
  const reply = await blocked;
  expect(reply.status()).toBe(429);
  const { code, seconds } = await reason(reply);
  expect(code).toBe('auth.too_many_attempts');
  expect(seconds).toBeGreaterThan(0);
  expect(seconds).toBeLessThanOrEqual(900);
  await alert.evaluate((el) => {
    el.textContent = 'Try again in 1 minute';
  });
  await expect(alert).toContainText('Try again in ' + Math.ceil(seconds / 60) + ' minutes', wait);
  expect((await page.context().cookies()).some((c) => c.name === 'ifc_rt')).toBe(false);
  const fresh = person();
  await signUpInBrowser(page, fresh);
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  await restartService('identity', {
    [front]: 'everyone',
    LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_AFTER: '1',
    LOCAL_STACK_IDENTITY_SIGNIN_CHALLENGE_ROUND: randomUUID(),
  });
  try {
    await password(page, fresh, fresh.password + '-wrong');
    await expect(alert).toContainText(/didn.t match/, wait);
    const required = page.waitForResponse((r) => login(r) && r.status() === 403);
    const issued = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.challenge'));
    const accepted = page.waitForResponse((r) => login(r) && r.ok());
    await password(page, fresh, fresh.password);
    expect((await reason(await required)).code).toBe('auth.challenge_required');
    expect((await issued).status()).toBe(200);
    const once = await accepted;
    await expectSignedIn(page, fresh);
    const used = await page.request.fetch(once.request());
    expect(used.status()).toBe(403);
    expect((await reason(used)).code).toBe('auth.challenge_used');
  } finally {
    await restartService('identity', { [front]: 'everyone' });
  }
});
