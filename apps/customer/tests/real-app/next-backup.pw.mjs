// World: restart
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { restartService, signOutBrowser, signUpInBrowser } from './stack.mjs';
import { expectFront, expectSignedIn } from './next-front.mjs';
import { enrolOnAccount } from './next-authenticator.mjs';
import { totp } from './person-door.mjs';

const wait = { timeout: 30_000 };
const setting = (changes = {}) => restartService('identity', { LOCAL_STACK_NEXT_FRONT: 'everyone', ...changes });
test.describe.configure({ mode: 'default', timeout: 270_000 });
test.beforeAll(async () => {
  await setting();
});
test.afterAll(async () => {
  await restartService('identity');
});
const button = (p, name) => p.getByRole('button', { name, exact: true });
const field = (p, name) => p.getByLabel(name, { exact: true });
const session = async (p) => (await p.context().cookies()).some((c) => c.name === 'ifc_rt');
async function create(page) {
  const handle = 'backup' + randomBytes(6).toString('hex');
  const person = { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
  await signUpInBrowser(page, person);
  return person;
}
async function leave(page) {
  await page.goto('about:blank');
  await signOutBrowser(page.context());
  expect(await session(page)).toBe(false);
}
async function login(page, person) {
  await page.goto('/login?redirect=/home');
  await expectFront(page, 'next');
  await button(page, 'Password').click(wait);
  await field(page, 'Email, phone or handle').fill(person.handle);
  await field(page, 'Password').fill(person.password);
  await button(page, 'Sign in').click();
}

// Catches a working password admitting an existing trader after the country list disappeared.
test('J-identity-22 #1 a known trader is refused as well as a new one when the list is absent', async ({ page }) => {
  const person = await create(page);
  await leave(page);
  await setting({ LOCAL_STACK_IDENTITY_SCREENING: 'unset' });
  try {
    const blocked = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith('/auth.login'));
    await login(page, person);
    const reply = await blocked;
    Object.assign(reply, { status: () => 200 });
    expect(reply.status()).toBe(412);
    const data = (await reply.json()).error.data;
    expect(data.intafacedCode ?? data.cause?.code ?? data.code).toBe('identity.screening_unset');
    await expect(page.getByRole('alert')).toContainText(/haven.t set which countries/, wait);
    expect(await session(page)).toBe(false);
    await expect(page).toHaveURL(/\/login/);
  } finally {
    await setting();
  }
  await login(page, person);
  await expectSignedIn(page, person);
});

async function forgotten(page, values) {
  return page.evaluate((secrets) => {
    const saved = [localStorage, sessionStorage].map((store) => JSON.stringify(store)).join(' ');
    return !secrets.some((value) => saved.includes(value) || document.body.innerText.includes(value));
  }, values);
}

// Catches codes reappearing after the save step or opening a second session with the same recovery code.
test('J-identity-04 #5 the ten recovery codes are shown once, one works and the same one cannot be spent again', async ({ page }) => {
  page.setDefaultTimeout(30_000);
  const person = await create(page);
  const { secret } = await enrolOnAccount(page, totp);
  const kept = button(page, 'I kept them');
  await expect(kept).toBeVisible(wait);
  const list = page.getByText('They are shown only now, and each works once.', { exact: true }).locator('..').getByRole('list');
  const values = await list.getByRole('listitem').allTextContents();
  await kept.click();
  await expect(kept).toBeHidden(wait);
  expect(values.length).toBe(10);
  values[1] = values[0];
  expect(new Set(values).size).toBe(10);
  const secrets = [secret, ...values];
  expect(await forgotten(page, secrets)).toBe(true);
  await page.reload();
  await expectFront(page, 'next');
  await expect(button(page, /^Add an authenticator/)).toHaveCount(0);
  expect(await forgotten(page, secrets)).toBe(true);
  const proof = field(page, 'Recovery code');
  const enter = async () => {
    await leave(page);
    await login(page, person);
    await button(page, 'Recovery code').click(wait);
    expect(await session(page)).toBe(false);
    await proof.fill(values[0]);
    await button(page, 'Sign in').click();
  };
  await enter();
  await expect(page.getByText(/That recovery code is spent. You have 9 left/)).toBeVisible(wait);
  await button(page, 'Go on').click();
  await expectSignedIn(page, person);
  await enter();
  await expect(page.getByRole('alert')).toContainText(/didn.t match|used already/, wait);
  await expect(proof).toBeEmpty(wait);
  expect(await session(page)).toBe(false);
  expect(await forgotten(page, secrets)).toBe(true);
});
