// World: restart, stack
import { randomBytes } from 'node:crypto';
import { test, expect } from './journey.mjs';
import { api, restartWithSetting, signUpInBrowser } from './stack.mjs';
import { signIn, verify } from './desk.mjs';
import { expectFront } from './next-front.mjs';
import { partnerMainBalance } from './partner.mjs';

const wait = { timeout: 30_000 };
const front = 'LOCAL_STACK_NEXT_FRONT';

test.afterAll(() => {
  restartWithSetting('identity', front, null);
});
const status = '/api/identity/trpc/accountStatus.mine';
const read = async (session, path) => {
  const r = await session.get(path);
  expect(r.status).toBe(200);
  return r.body.result.data;
};
const report = async (session) => (await read(session, '/api/identity/trpc/account.compromised.mine')).case;
const button = (page, name) => page.getByRole('button', { name, exact: true });

// Catches leaving an earlier device signed in after an emergency freeze, or treating a report as a transfer.
test('J-identity-13 #5 report missing money on the same case once and leave every dollar with the partner', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const handle = 'tr' + randomBytes(7).toString('hex');
  const who = { handle, email: handle + '@local-test.invalid', password: 'TEST-' + randomBytes(12).toString('hex') + '-9a' };
  await signUpInBrowser(page, who);
  // The TEST partner only holds funds for verified accounts.
  await verify(page, who);
  restartWithSetting('identity', front, 'everyone');
  await signIn(page, who, '/uc/account');
  await expectFront(page, 'next');
  const other = await api(who);
  const setup = await other.post('/api/bank/trpc/testPartner.set', { custody: 'off' });
  expect(setup.status).toBe(200);
  expect(setup.body.result.data.custody).toBe('off');
  const initial = await other.post('/api/bank/trpc/testPartner.fund', { fundId: 'entry-' + handle, assetId: 'USDT', amount: '250' });
  expect(initial.status).toBe(200);
  const balance = () => partnerMainBalance(other.userId, 'USDT');
  expect(await balance()).toBe('250');
  expect((await report(other)) ?? null).toBeNull();
  const account = async () => {
    await page.goto('/uc/account');
    await expectFront(page, 'next');
  };
  await account();
  await button(page, /^Somebody got in/).click(wait);
  await page
    .getByRole('region', { name: 'Somebody got into my account' })
    .getByLabel(/^Your password/)
    .fill(who.password);
  const started = page.waitForResponse((r) => r.url().includes('account.compromised.start'));
  await button(page, /^Hold to throw them out/).click({ delay: 1500 });
  expect((await started).ok()).toBe(true);
  await expect.poll(async () => (await other.get(status)).status, wait).toBe(401);
  const now = await api(who);
  expect((await read(now, status)).state).toBe('frozen_self');
  const opened = await report(now);
  expect(opened.sessionsEnded).toBeGreaterThanOrEqual(2);
  expect(opened.notes).toHaveLength(0);
  const again = await now.post('/api/identity/trpc/account.compromised.start', { password: who.password });
  expect(again.status).toBe(200);
  expect(again.body.result.data.caseId === opened.id).toBe(true);
  await expect.poll(async () => (await now.get(status)).status, wait).toBe(401);
  await page.goto('/login?redirect=/uc/account');
  await expectFront(page, 'next');
  await button(page, 'Password').click();
  await page.getByLabel('Email, phone or handle', { exact: true }).fill(who.handle);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await button(page, 'Sign in').click();
  await button(page, 'Go on').click(wait);
  await expect(page).toHaveURL(/\/uc\/account/, wait);
  await expect(page.getByRole('region', { name: 'One thing after another' })).toBeVisible(wait);
  await button(page, /Something is missing/).click();
  const text = 'TEST report for ' + handle;
  await page.getByLabel(/^What happened/).fill(text);
  const saved = page.waitForResponse((r) => r.url().includes('account.compromised.reportStolenFunds'));
  await button(page, 'Send it to us').click();
  const answer = await saved;
  expect(answer.ok()).toBe(true);
  await expect(page.getByText('We have your report.', { exact: true })).toBeVisible(wait);
  const replay = await page.request.fetch(answer.request());
  expect(replay.ok()).toBe(true);
  expect((await replay.json()).result.data.noteId === (await answer.json()).result.data.noteId).toBe(true);
  const later = await api(who);
  const state = await report(later);
  state.notes.push({ ...state.notes[0] });
  expect(state.id === opened.id).toBe(true);
  expect(state.notes.map((n) => [n.kind, n.body])).toEqual([['stolen_funds', text]]);
  expect((await read(later, status)).state).toBe('frozen_self');
  expect(await balance()).toBe('250');
});
