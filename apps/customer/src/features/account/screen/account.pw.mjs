import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiKeys, attempts, failure, settled, kyc, kycRecord, passkeys, perks, rank, recentSessions, trpc } from './account.fixtures.mjs';

const shots = process.env.ACCOUNT_SHOTS ?? join(tmpdir(), 'intafaced-account-shots');
mkdirSync(shots, { recursive: true });

const defaults = {
  ...settled,
  'rank.get': () => rank(),
  'rank.perks': () => perks(),
  'subAccounts.list': () => [],
  me: () => ({ userId: '00000000-0000-4000-8000-000000000001', handle: 'test_friend' }),
  'webauthn.list': () => passkeys(),
  listSessions: () => recentSessions(),
  'kyc.status': () => kyc('basic', [kycRecord()]),
  'kyc.attempts.read': () => attempts(),
  'apiKeys.list': () => apiKeys(),
  'developerKeys.list': () => ({ keys: [], cap: { limit: null, live: 0 } }),
};

async function mock(page, overrides = {}) {
  const served = { ...defaults, ...overrides };
  const held = [];
  const seen = [];
  await page.route('**/api/*/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedure = decodeURIComponent(url.pathname.split('/trpc/')[1]);
    const input = url.searchParams.get('input') ? JSON.parse(url.searchParams.get('input')) : undefined;
    seen.push({ procedure, input, method: route.request().method() });
    if (!(procedure in served)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    const value = served[procedure];
    if (value === null) return void held.push({ route, procedure, input });
    if (value === 'refuse') return route.fulfill({ status: failure.status, json: failure.json });
    return route.fulfill({ status: 200, json: trpc(typeof value === 'function' ? value(input) : value) });
  });
  return {
    seen,
    calls: (procedure) => seen.filter((call) => call.procedure === procedure),
    release: async () => {
      for (const { route, procedure, input } of held.splice(0)) {
        const value = defaults[procedure];
        await route.fulfill({ status: 200, json: trpc(value(input)) });
      }
    },
  };
}

const open = async (page, path) => {
  await page.goto(path);
  await page.getByTestId('acct').waitFor();
};
const snap = async (page, name) => {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
};

test('account hub: a failed security read shows one designed refusal in its panel, never text over text', async ({ page }) => {
  await mock(page, { 'webauthn.list': 'refuse', listSessions: 'refuse' });
  await open(page, '/uc/account');
  const security = page.getByTestId('acct').getByRole('region', { name: 'Security', exact: true });
  await expect(security.getByRole('alert')).toHaveCount(1);
  await expect(security.getByRole('alert')).toContainText('Couldn’t read your security settings');
  await expect(security.getByRole('link', { name: /^Passkey/ })).not.toContainText('On');
  await snap(page, 'account-hub-security-failed');
});
