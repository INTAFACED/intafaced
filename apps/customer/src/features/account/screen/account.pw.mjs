import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  apiKeys,
  attempts,
  failure,
  settled,
  kyc,
  kycRecord,
  noSessions,
  passkeys,
  perks,
  rank,
  recentSessions,
  trpc,
} from './account.fixtures.mjs';

const shots = process.env.ACCOUNT_SHOTS ?? join(tmpdir(), 'intafaced-account-shots');
mkdirSync(shots, { recursive: true });

const forbidden =
  /unavailable|not connected|restricted|fixture|lifecycle|\bspaces?\b|\broom\b|\bledger\b|\btier\b|partition|identity service/i;
const preferenceKey = 'intafaced.customer.view.v1';
const customerSentences = [
  'Your account is active. Nothing is restricted.',
  'Nothing is restricted on your account.',
  'No membership tier is published, so there is nothing to join and nothing is charged.',
];
const pageWords = async (page) =>
  customerSentences.reduce((text, sentence) => text.split(sentence).join(''), await page.getByTestId('acct').innerText());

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
async function shootBoth(page, name) {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await snap(page, `${name}-${size.width}x${size.height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}
const watch = (page) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
};
const rem = (page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('the settings pages on desktop stand beside the account rail with the current page marked, ?look=a and ?look=b draw the same, the phone keeps its settings frame with its sections in rows above the room', async ({
  page,
}) => {
  const errors = watch(page);
  await mock(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/uc/safe/api-keys/new');
  const frame = page.getByTestId('acct');
  expect(await frame.getAttribute('data-layout')).toBe(null);
  const unit = await rem(page);
  const nav = page.getByTestId('acct-nav');
  const title = nav.locator('.acct-nav__title');
  const rail = nav.locator('ul');
  const body = page.getByTestId('acct-body');
  await expect(title).toBeVisible();
  const [frameBox, titleBox, railBox, bodyBox] = [
    await frame.boundingBox(),
    await title.boundingBox(),
    await rail.boundingBox(),
    await body.boundingBox(),
  ];
  expect(Math.round(titleBox.width)).toBe(Math.round(frameBox.width - 2));
  expect(Math.round(railBox.width)).toBe(Math.round(frameBox.width - 2));
  expect(railBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  expect(bodyBox.y).toBeGreaterThanOrEqual(railBox.y + railBox.height - 1);
  expect(Math.round(bodyBox.width)).toBe(Math.round(frameBox.width - 2));
  const links = page.getByTestId('acct-nav').locator('a');
  expect(await links.allTextContents()).toEqual(['Account', 'Security', 'Verification', 'Display']);
  expect(await links.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)))).toEqual(
    Array(4).fill(Math.round(1.5 * unit)),
  );
  expect(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).toEqual([
    '/uc/account',
    '/uc/safe',
    '/verification',
    '/view',
  ]);
  await expect(page.getByRole('heading', { level: 1, name: 'Create an API key' })).toBeVisible();
  await expect(page.getByTestId('acct-nav').locator('a[aria-current="page"]')).toHaveText('Security');
  expect(await noOverflow(page)).toBe(true);
  await links.nth(3).click();
  await expect(page).toHaveURL(/\/view$/);
  await expect(page.locator('[data-room="settings"]')).toBeVisible();
  await expect(page.getByTestId('acct-body'), 'a page in the app system has no settings frame').toHaveCount(0);
  await open(page, '/uc/safe/api-keys/new');
  await links.nth(0).click();
  await expect(page).toHaveURL(/\/uc\/account$/);
  await expect(page.getByRole('region', { name: 'Security', exact: true })).toBeVisible();
  for (const variant of ['a', 'b']) {
    await open(page, `/uc/safe/api-keys/new?look=${variant}`);
    expect(await frame.getAttribute('data-layout')).toBe(null);
    await expect(title).toBeVisible();
    expect(Math.round((await rail.boundingBox()).width)).toBe(Math.round(railBox.width));
    expect(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).toEqual([
      '/uc/account',
      '/uc/safe',
      '/verification',
      '/view',
    ]);
  }
  await snap(page, 'account-phone-390x844');
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/uc/safe/api-keys/new');
  await expect(nav, 'the desktop account rail, project-state decision PR #5070').toHaveClass(/acc-rail/);
  await expect(body, 'a page of the account rail has no settings frame').toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Create an API key' })).toBeVisible();
  await expect(nav.locator('a[aria-current="page"]')).toHaveText(/^API keys/);
  const [deskRail, roomBox] = [await nav.boundingBox(), await page.locator('.acc-room').boundingBox()];
  expect(roomBox.x).toBeGreaterThanOrEqual(deskRail.x + deskRail.width - 1);
  expect(roomBox.width).toBeGreaterThan(35 * (await rem(page)));
  await nav.getByRole('link', { name: /^Settings/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(nav.locator('a[aria-current="page"]'), 'the desktop account rail, project-state decision PR #5070').toHaveText(/^Settings/);
  expect(await noOverflow(page)).toBe(true);
  await open(page, '/uc/safe/api-keys/new');
  await nav.getByRole('link', { name: 'Overview', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  await expect(nav.getByRole('link', { name: /^API keys/ })).toHaveAttribute('href', '/uc/safe/api-keys');
  for (const variant of ['a', 'b']) {
    await open(page, `/uc/safe/api-keys/new?look=${variant}`);
    expect(await frame.getAttribute('data-layout')).toBe(null);
    await expect(nav.locator('a[aria-current="page"]')).toHaveText(/^API keys/);
  }
  expect(errors).toEqual([]);
});

test('account: ID in mono with Copy, rank card, the blocked subaccount cards shown, no old cross-links, plain words', async ({
  page,
  context,
}) => {
  const errors = watch(page);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mock(page);
  await open(page, '/uc/account');
  const handle = page.locator('section[aria-label="Handle"]');
  await expect(handle).toContainText('@test_friend');
  const id = page.locator('section[aria-label="Account ID"]');
  await expect(id).toContainText('Account ID');
  await expect(id.getByTestId('subaccounts__ref')).toHaveText('00000000-0000-4000-8000-000000000001');
  expect(await id.getByTestId('subaccounts__ref').evaluate((node) => getComputedStyle(node).fontFamily)).toMatch(/mono/i);
  await id.getByRole('button', { name: 'Copy account ID' }).click();
  await expect(id.getByRole('button', { name: 'Copy account ID' })).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('00000000-0000-4000-8000-000000000001');
  await expect(page.getByTestId('rank-perks')).toContainText('Rank 2');
  await expect(page.getByTestId('rank-perks')).toContainText('Trading fee discount');
  await expect(page.getByTestId('rank-perks')).toContainText('0.5%');
  await expect(page.getByTestId('rank-perks')).not.toContainText(/Card level|Copy follower cap|Lobby host|OTC access|Launchpad|P2P limit/);
  await expect(page.getByTestId('subaccounts__list')).toContainText('No strategy subaccounts yet');
  await expect(page.getByTestId('subaccounts__create')).toBeVisible();
  for (const href of ['/uc/safe/api-keys', '/verification', '/uc/safe/post-quantum'])
    await expect(page.getByTestId('acct').locator(`a[href="${href}"]`)).toHaveCount(1);
  expect(await pageWords(page)).not.toMatch(forbidden);
  await shootBoth(page, 'account-loaded');
  expect(errors).toEqual([]);
});

test('account: loading, error and empty states sit inside their cards', async ({ page }) => {
  const errors = watch(page);
  const api = await mock(page, { 'rank.get': null });
  await open(page, '/uc/account');
  await expect(page.getByTestId('rank-perks')).toContainText('Loading your rank');
  await shootBoth(page, 'account-loading');
  await api.release();
  await expect(page.getByTestId('rank-perks')).toContainText('Rank 2');
  await expect(page.getByTestId('subaccounts__list')).toContainText('No strategy subaccounts yet');
  await shootBoth(page, 'account-empty');
  const failed = await page.context().newPage();
  await mock(failed, { 'rank.get': 'refuse' });
  await failed.goto('/uc/account');
  await failed.getByTestId('acct').waitFor();
  await expect(failed.getByTestId('rank-perks')).toContainText('Couldn’t read your rank');
  await expect(failed.locator('section[aria-label="Account ID"]')).toContainText('Account ID');
  await shootBoth(failed, 'account-error');
  expect(errors).toEqual([]);
});

const appRow = (page) =>
  page.evaluate(() => {
    const scope = document.querySelector('[data-testid="acct"] [data-system="app"]');
    const probe = document.createElement('div');
    probe.style.blockSize = 'var(--app-row-1)';
    scope.append(probe);
    const one = probe.getBoundingClientRect().height;
    probe.remove();
    return one;
  });

test('account hub (#15061): the app system draws the room, its doors are one-line rows, Security says what it holds', async ({ page }) => {
  const errors = watch(page);
  await mock(page);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page, '/uc/account');
    const hub = page.getByTestId('acct');
    await expect(hub.locator('[data-system="app"]')).toHaveCount(1);
    await expect(hub.getByTestId('acct-body')).toHaveCount(0);
    const security = hub.getByRole('region', { name: 'Security', exact: true });
    await expect(security.getByRole('link', { name: /^Passkey/ })).toHaveAttribute('href', '/uc/safe#security-passkeys');
    await expect(security.getByRole('link', { name: /^Passkey/ })).toContainText('On');
    await expect(security.getByRole('link', { name: /^Devices/ })).toContainText('signed in');
    await expect(hub.getByTestId('acct-nav').getByRole('link', { name: /^API keys/ })).toHaveAttribute('href', '/uc/safe/api-keys');
    const one = await appRow(page);
    expect(one).toBeGreaterThanOrEqual(size.width < 1024 ? 52 : 34);
    const heights = await security
      .getByRole('link')
      .evaluateAll((rows) =>
        rows.filter((row) => row.getClientRects().length).map((row) => Math.round(row.getBoundingClientRect().height)),
      );
    expect(heights.length).toBeGreaterThan(3);
    for (const height of heights) expect(height).toBe(Math.round(one));
    const phone = size.width < 1024;
    await expect(hub.getByRole('region', { name: 'App', exact: true })).toBeVisible({ visible: phone });
    await expect(hub.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible({ visible: phone });
    await expect(hub.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible({ visible: !phone });
    expect(await noOverflow(page)).toBe(true);
    await snap(page, `account-hub-${size.width}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  expect(errors).toEqual([]);
});

test('account hub: a failed security read shows one designed refusal in its panel, never text over text', async ({ page }) => {
  await mock(page, { 'webauthn.list': 'refuse', listSessions: 'refuse' });
  await open(page, '/uc/account');
  const security = page.getByTestId('acct').getByRole('region', { name: 'Security', exact: true });
  await expect(security.getByRole('alert')).toHaveCount(1);
  await expect(security.getByRole('alert')).toContainText('Couldn’t read your security settings');
  await expect(security.getByRole('link', { name: /^Passkey/ })).not.toContainText('On');
  await snap(page, 'account-hub-security-failed');
});

const panel = (page, title) => page.locator('section').filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) });

test('security: passkeys and devices on the page, their sign-outs and removal one tap away, no raw id', async ({ page }) => {
  const errors = watch(page);
  await mock(page);
  await open(page, '/uc/safe');
  const methods = panel(page, 'Sign-in methods');
  await expect(methods.getByRole('button', { name: 'Passkeys', exact: true })).toBeVisible();
  await expect(methods.getByRole('button', { name: 'Add passkey', exact: true })).toBeVisible();
  await expect(methods.getByRole('button', { name: 'An authenticator app', exact: true })).toBeVisible();
  const devices = panel(page, 'Your devices');
  await expect(devices).toContainText('2 signed in');
  await expect(devices.getByRole('button', { name: 'Sign out everywhere', exact: true })).toBeVisible();
  await expect(page.getByTestId('acct')).not.toContainText('Status is not available here');
  expect(await pageWords(page)).not.toMatch(forbidden);
  expect(await pageWords(page)).not.toMatch(/11111111|22222222/);
  await shootBoth(page, 'security-loaded');
  const sheet = page.getByRole('dialog');
  await methods.getByRole('button', { name: 'Passkeys', exact: true }).click();
  const keys = sheet.getByRole('region', { name: 'Passkeys', exact: true });
  await expect(keys).toContainText('Added');
  await expect(keys.getByRole('button', { name: /^Remove passkey / })).toHaveCount(1);
  const visibleIds = await keys
    .locator('[data-testid="security__rows"] [data-testid="security__ref"]')
    .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().width > 2).length);
  expect(visibleIds).toBe(0);
  await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await devices.getByRole('listitem').getByRole('button').first().click();
  const seats = sheet.getByRole('region', { name: 'Where you’re signed in', exact: true });
  const signOut = seats.getByRole('button', { name: /^Sign out the session last active / });
  await expect(signOut).toHaveCount(2);
  expect(await seats.innerText()).not.toMatch(/11111111|22222222/);
  await signOut.first().click();
  await expect(sheet.last()).toContainText('Sign out this session?');
  await sheet.last().getByRole('button', { name: 'Sign out this session', exact: true }).waitFor();
  await snap(page, 'security-dialog');
  expect(errors).toEqual([]);
});

test('security: empty and error states', async ({ page }) => {
  const errors = watch(page);
  await mock(page, {
    'webauthn.list': () => [],
    listPasskeys: () => ({ ...settled.listPasskeys(), passkeys: [] }),
    listSessions: () => noSessions(),
    'apiKeys.list': () => [],
  });
  await open(page, '/uc/safe');
  const methods = panel(page, 'Sign-in methods');
  await expect(methods.getByRole('listitem').filter({ hasText: 'Passkeys' })).toContainText('None yet');
  await expect(methods.getByRole('button', { name: 'Add passkey', exact: true })).toBeVisible();
  await expect(panel(page, 'Security log')).toContainText('Nothing has happened on this account yet.');
  await shootBoth(page, 'security-empty');
  await methods.getByRole('button', { name: 'Passkeys', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('region', { name: 'Passkeys', exact: true })).toContainText('No passkeys yet');
  await open(page, '/uc/safe#devices');
  await expect(page.getByRole('dialog').getByTestId('identity-sessions')).toContainText('No active sessions');
  const failed = await page.context().newPage();
  await mock(failed, { listPasskeys: 'refuse', listSessions: 'refuse' });
  await failed.goto('/uc/safe');
  await failed.getByTestId('acct').waitFor();
  await expect(panel(failed, 'Sign-in methods').getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
  await expect(failed.getByRole('alert').filter({ hasText: 'We couldn’t read your devices' })).toBeVisible();
  await shootBoth(failed, 'security-error');
  expect(errors).toEqual([]);
});

test('security: loading state', async ({ page }) => {
  const api = await mock(page, { listPasskeys: null, listSessions: null });
  await open(page, '/uc/safe');
  const methods = panel(page, 'Sign-in methods');
  await expect(methods.getByRole('status')).toBeVisible();
  await expect(panel(page, 'Your devices').getByRole('status')).toBeVisible();
  await shootBoth(page, 'security-loading');
  await api.release();
  await expect(methods.getByRole('button', { name: 'Passkeys', exact: true })).toBeVisible();
  await expect(panel(page, 'Your devices')).toContainText('2 signed in');
});

for (const [tier, tag, status] of [
  ['none', 'Not verified', 'working'],
  ['basic', 'Basic', 'filled'],
  ['full', 'Full', 'filled'],
]) {
  test(`verification: level "${tag}" as a big figure, then the request form one tap away, in plain words`, async ({ page }) => {
    const errors = watch(page);
    await mock(page, { 'kyc.status': () => kyc(tier, tier === 'none' ? [] : [kycRecord()]) });
    await open(page, '/verification');
    const level = page.getByTestId('verification__level-tag');
    await expect(level).toHaveText(tag);
    await expect(level).toHaveAttribute('data-status', status);
    const bank = page.getByRole('region', { name: 'Verification for the bank', exact: true });
    const ladder = page.getByRole('region', { name: 'What each level unlocks', exact: true });
    const sizeOf = (locator) => locator.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(await sizeOf(level)).toBeGreaterThan(await sizeOf(bank.locator('.app-pline').first()));
    const [bankBox, capsBox, ladderBox] = [
      await bank.boundingBox(),
      await page.getByRole('region', { name: 'Capabilities', exact: true }).boundingBox(),
      await ladder.boundingBox(),
    ];
    expect(Math.round(bankBox.y)).toBeLessThan(Math.round(capsBox.y));
    expect(Math.round(ladderBox.x)).toBeGreaterThanOrEqual(Math.round(bankBox.x + bankBox.width));
    await page
      .getByRole('region', { name: 'Your documents', exact: true })
      .getByRole('button', { name: /^What we keep/ })
      .click();
    await expect(page.getByTestId('verification__request')).toContainText(
      'Sending this asks for a review. It doesn’t change your level unless it’s approved.',
    );
    await expect(page.getByTestId('acct')).not.toContainText('Submitting does not approve');
    const asks = { none: ['Basic', 'Full', 'Institutional'], basic: ['Full', 'Institutional'], full: ['Institutional'] };
    expect(await page.getByTestId('verification__request').locator('select option').allTextContents()).toEqual(asks[tier]);
    await expect(page.getByRole('button', { name: 'Read current records' })).toHaveCount(0);
    await expect(page.getByTestId('verification__request').locator('a[data-testid="text-link"]')).toHaveAttribute('href', '/support');
    expect(await pageWords(page)).not.toMatch(forbidden);
    await shootBoth(page, `verification-${tier}`);
    expect(errors).toEqual([]);
  });
}

const deskLook = (page) =>
  page.evaluate(() => {
    const css = (node) => getComputedStyle(node);
    const shows = (value) =>
      [...value.matchAll(/rgba?\(([^)]*)\)/g)].some(([, parts]) => {
        const alpha = parts.split(',')[3];
        return alpha === undefined || parseFloat(alpha) > 0;
      });
    const frame = document.querySelector('[data-testid="acct"]');
    const probe = document.createElement('div');
    probe.style.background = 'var(--lit-solid-bg)';
    frame.append(probe);
    const panelFill = css(probe).backgroundColor;
    probe.remove();
    const open = document.querySelector('[data-testid="acct-nav"] a[aria-current="page"]');
    const surfaces = [...document.querySelectorAll('[data-testid="acct-body"] .lit-surface')];
    return {
      frameEdge: css(frame).borderTopColor,
      frameFill: css(frame).backgroundColor,
      panelFill,
      openBars: [css(open).borderInlineStartWidth, css(open).borderBottomWidth],
      openFill: css(open).backgroundColor,
      surfaces: surfaces.length,
      rimmed: surfaces.filter((node) => [css(node).boxShadow, getComputedStyle(node, '::before').backgroundImage].some(shows)).length,
    };
  });

test("desk look (#14308): the settings panel is a desk tile, its open section a raised pill, its rooms' panels and review dialog the desk's", async ({
  page,
}) => {
  const errors = watch(page);
  await mock(page, { 'kyc.status': () => kyc('basic', [kycRecord()]) });
  await open(page, '/uc/safe/api-keys/new');
  await expect(page.getByTestId('acct-body'), 'on desktop the account rail stands where the settings frame was').toHaveCount(0);
  const rail = await deskLook(page);
  expect(rail.openBars).toEqual(['0px', '0px']);
  expect(rail.openFill).not.toBe('rgba(0, 0, 0, 0)');
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/uc/safe/api-keys/new');
  await expect(
    page.getByTestId('acct-body'),
    'Security is drawn by the app system now; on a phone the settings frame still holds a new API key',
  ).toBeVisible();
  const look = await deskLook(page);
  expect(look.frameEdge).toBe('rgba(0, 0, 0, 0)');
  expect(look.frameFill).toBe(look.panelFill);
  expect(look.openBars).toEqual(['0px', '0px']);
  expect(look.openFill).not.toBe('rgba(0, 0, 0, 0)');
  expect(look.rimmed).toBe(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, '/verification');
  await page
    .getByRole('region', { name: 'Your documents', exact: true })
    .getByRole('button', { name: /^What we keep/ })
    .click();
  await page.getByTestId('verification__request').getByLabel('Country code').fill('DE');
  await page.getByRole('button', { name: 'Review request' }).click();
  const dialog = page.getByRole('dialog', { name: 'Review your request' });
  await expect(dialog).toContainText('Submit this request');
  const dialogLook = await dialog.evaluate((node) => {
    const css = getComputedStyle(node);
    return {
      edge: css.borderTopStyle === 'none' || parseFloat(css.borderTopWidth) === 0 ? 'rgba(0, 0, 0, 0)' : css.borderTopColor,
      sheet: node.classList.contains('app-sheet'),
    };
  });
  expect(dialogLook.sheet).toBe(true);
  expect(dialogLook.edge).toBe('rgba(0, 0, 0, 0)');
  await expect(dialog).toHaveAttribute('aria-modal', 'true');
  await expect(dialog.locator('.app-head').first()).toHaveText('Review your request');
  await snap(page, 'verification-review-1440x900');
  expect(errors).toEqual([]);
});

test('verification: empty and error states', async ({ page }) => {
  await mock(page, { 'kyc.status': () => kyc('none', []) });
  await open(page, '/verification');
  const latest = (on) => on.getByRole('region', { name: 'Latest request', exact: true });
  await expect(latest(page)).toContainText('No request yet');
  await page
    .getByRole('region', { name: 'Your documents', exact: true })
    .getByRole('button', { name: /^What we keep/ })
    .click();
  await expect(page.getByTestId('verification__records')).toContainText('No requests yet');
  await shootBoth(page, 'verification-empty');
  const failed = await page.context().newPage();
  await mock(failed, { 'kyc.status': 'refuse' });
  await failed.goto('/verification');
  await failed.getByTestId('acct').waitFor();
  await expect(failed.getByTestId('verification__list')).toContainText(/Couldn.t|can.t|try again/i);
  await expect(latest(failed)).toContainText('Not read');
  await expect(latest(failed)).not.toContainText('No request yet');
  await shootBoth(failed, 'verification-error');
});

test('verification: loading state', async ({ page }) => {
  const api = await mock(page, { 'kyc.status': null });
  await open(page, '/verification');
  await shootBoth(page, 'verification-loading');
  const latest = page.getByRole('region', { name: 'Latest request', exact: true });
  await expect(latest).toContainText('Reading');
  await expect(latest).not.toContainText('No request yet');
  await api.release();
  await expect(page.getByTestId('verification__level-tag')).toHaveText('Basic');
});

test('settings: the drawn screen, dark only, each choice saves to this device, no internal words', async ({ page }) => {
  const errors = watch(page);
  await mock(page);
  await open(page, '/view');
  const body = page.getByTestId('acct');
  await expect(body.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  const theme = body.getByRole('group', { name: 'Theme', exact: true });
  await expect(theme.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  for (const name of ['Light', 'Match device']) await expect(theme.getByRole('button', { name })).toBeDisabled();
  await expect(body.getByText('Favorites view')).toHaveCount(0);
  expect(await body.getByRole('combobox', { name: 'Language', exact: true }).locator('option').count()).toBeLessThanOrEqual(4);
  const language = body.getByRole('combobox', { name: 'Language', exact: true });
  const upColour = body.getByRole('combobox', { name: 'Up colour', exact: true });
  const hide = body.getByRole('checkbox', { name: 'Hide balance values', exact: true });
  const currency = body.getByRole('combobox', { name: 'Display currency', exact: true });
  const zone = body.getByRole('combobox', { name: 'Time zone', exact: true });
  for (const control of [language, upColour, hide, currency, zone]) await expect(control).toBeVisible();
  await expect(body.getByRole('group', { name: 'Default view', exact: true })).toHaveCount(0);
  await upColour.selectOption('red');
  await hide.check();
  await zone.selectOption('UTC+8');
  await body.getByRole('group', { name: 'Chart on phone', exact: true }).getByRole('button', { name: 'Bottom' }).click();
  await body.getByRole('checkbox', { name: 'Show old fills', exact: true }).check();
  const saved = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), preferenceKey));
  expect(saved).toMatchObject({
    upColor: 'red',
    hideBalances: true,
    timeZone: 'UTC+8',
    phoneChart: 'bottom',
    showFills: true,
    theme: 'dark',
  });
  expect(await body.innerText()).not.toMatch(forbidden);
  await body.getByTestId('view-quick-sizes-row').click();
  await page.getByRole('dialog', { name: 'Quick sizes' }).getByLabel('Quick sizes').fill('0.1, 0.5');
  await page.getByRole('button', { name: 'Save quick sizes' }).click();
  await expect(page.getByText('Quick sizes saved.')).toBeVisible();
  await page.getByRole('dialog', { name: 'Quick sizes' }).getByRole('button', { name: 'Close' }).click();
  await expect(body.getByTestId('view-quick-sizes-row')).toContainText('0.1 · 0.5');
  await shootBoth(page, 'display-loaded');
  await body.getByRole('button', { name: 'Restore defaults' }).click();
  const restored = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), preferenceKey));
  expect(restored).toMatchObject({ upColor: 'green', hideBalances: false, phoneChart: 'top', showFills: false, theme: 'dark' });
  expect(errors).toEqual([]);
});

test('keyboard: Tab reaches the sub-nav links first and the focus ring shows', async ({ page }) => {
  await mock(page);
  for (const [size, first] of [
    [{ width: 1440, height: 900 }, 'Overview'],
    [{ width: 390, height: 844 }, 'Account'],
  ]) {
    await page.setViewportSize(size);
    await open(page, '/uc/safe/api-keys/new');
    await page.locator('[data-testid="harness-bar"] a').last().focus();
    await page.keyboard.press('Tab');
    const focused = await page.evaluate(() => ({
      text: document.activeElement?.textContent,
      outline: getComputedStyle(document.activeElement).outlineStyle,
    }));
    expect(focused.text).toBe(first);
    expect(focused.outline).toBe('solid');
  }
});
