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
/**
 * The customer sentences where a word the plain-words check bars is the plain word itself, each removed whole before the
 * check: the same word anywhere else on a page still fails it.
 */
const customerSentences = [
  'Your account is active. Nothing is restricted.',
  'Nothing is restricted on your account.',
  'No membership tier is published, so there is nothing to join and nothing is charged.',
];
/** A page's words for the plain-words check, with the named customer sentences taken out. */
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
};

/**
 * Answer the calls (/api/<service>/trpc/<procedure>) the screen makes: every one the four sections read has a default.
 * A call with no answer here gets a 404, which the screen draws as its refusal. An override is a function of the
 * request input, `null` to hold the request until `release()`, 'refuse' for a 503, or a plain value. No service is contacted.
 */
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
/** One rem in px: the app's root is 14 px, and the screen's own frame is sized in rem. */
const rem = (page) => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('layout c: docked panel with header bar, 13.75rem rail beside the room, current link marked, ?look=a and ?look=b draw c', async ({
  page,
}) => {
  const errors = watch(page);
  await mock(page);
  await open(page, '/uc/account');
  const frame = page.getByTestId('acct');
  expect(await frame.getAttribute('data-layout')).toBe(null);
  const unit = await rem(page);
  const title = page.getByTestId('acct-nav').locator('.acct-nav__title');
  const rail = page.getByTestId('acct-nav').locator('ul');
  const body = page.getByTestId('acct-body');
  const [frameBox, titleBox, railBox, bodyBox] = [
    await frame.boundingBox(),
    await title.boundingBox(),
    await rail.boundingBox(),
    await body.boundingBox(),
  ];
  expect(Math.round(titleBox.width)).toBe(Math.round(frameBox.width - 2));
  expect(Math.round(railBox.width)).toBe(Math.round(13.75 * unit));
  expect(railBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  expect(bodyBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height - 1);
  expect(bodyBox.x).toBeGreaterThanOrEqual(railBox.x + railBox.width - 1);
  expect(bodyBox.width).toBeGreaterThan(40 * unit);
  const links = page.getByTestId('acct-nav').locator('a');
  expect(await links.allTextContents()).toEqual(['Account', 'Security', 'Trading permissions', 'Verification', 'Display']);
  expect(await links.evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height)))).toEqual(
    Array(5).fill(Math.round(1.7143 * unit)),
  );
  expect(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).toEqual([
    '/uc/account',
    '/uc/safe',
    '/uc/trading-permissions',
    '/verification',
    '/view',
  ]);
  await expect(page.getByTestId('acct-nav').locator('a[aria-current="page"]')).toHaveText('Account');
  // Walking the sub-nav changes the content and the marked link without a reload.
  await links.nth(1).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Security' })).toBeVisible();
  await expect(page.getByTestId('acct-nav').locator('a[aria-current="page"]')).toHaveText('Security');
  await links.nth(4).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Display' })).toBeVisible();
  await expect(page.getByTestId('acct-nav').locator('a[aria-current="page"]')).toHaveText('Display');
  expect(await noOverflow(page)).toBe(true);
  // ?look=a and ?look=b render the same docked panel c, with plain section links.
  for (const variant of ['a', 'b']) {
    await open(page, `/uc/account?look=${variant}`);
    expect(await frame.getAttribute('data-layout')).toBe(null);
    expect(Math.round((await rail.boundingBox()).width)).toBe(Math.round(13.75 * unit));
    expect(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href')))).toEqual([
      '/uc/account',
      '/uc/safe',
      '/uc/trading-permissions',
      '/verification',
      '/view',
    ]);
  }
  // Phone: docked panel keeps its header bar, with the section links as a wrapped row under it.
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, '/uc/account?look=a');
  await expect(title).toBeVisible();
  const [phoneTitle, phoneRail, phoneBody] = [await title.boundingBox(), await rail.boundingBox(), await body.boundingBox()];
  expect(phoneRail.y).toBeGreaterThanOrEqual(phoneTitle.y + phoneTitle.height - 1);
  expect(phoneBody.y).toBeGreaterThanOrEqual(phoneRail.y + phoneRail.height - 1);
  expect(await noOverflow(page)).toBe(true);
  await snap(page, 'account-phone-390x844');
  await page.setViewportSize({ width: 1440, height: 900 });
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
  // Perks of hidden features are not shown; the fee discount reads as a percent.
  await expect(page.getByTestId('rank-perks')).toContainText('Trading fee discount');
  await expect(page.getByTestId('rank-perks')).toContainText('0.5%');
  await expect(page.getByTestId('rank-perks')).not.toContainText(/Card level|Copy follower cap|Lobby host|OTC access|Launchpad|P2P limit/);
  // Strategy subaccounts are a blocked feature, not a hidden one: their cards show, empty, and refuse honestly.
  await expect(page.getByTestId('subaccounts__list')).toContainText('No strategy subaccounts yet');
  await expect(page.getByTestId('subaccounts__create')).toBeVisible();
  expect(
    await page.locator('[data-testid="acct-body"] a[href="/uc/safe"], [data-testid="acct-body"] a[href="/verification"]').count(),
  ).toBe(0);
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
  // Strategy subaccounts are a blocked feature: the empty list says so inside its card.
  await expect(page.getByTestId('subaccounts__list')).toContainText('No strategy subaccounts yet');
  await shootBoth(page, 'account-empty');
  // Error: the rank read fails; the rest of the page still works.
  const failed = await page.context().newPage();
  await mock(failed, { 'rank.get': 'refuse' });
  await failed.goto('/uc/account');
  await failed.getByTestId('acct').waitFor();
  await expect(failed.getByTestId('rank-perks')).toContainText('Couldn’t read your rank');
  await expect(failed.locator('section[aria-label="Account ID"]')).toContainText('Account ID');
  await shootBoth(failed, 'account-error');
  expect(errors).toEqual([]);
});

test('security: passkeys visible, sessions with Sign out, Sign out everywhere, no empty two-factor status line', async ({ page }) => {
  const errors = watch(page);
  await mock(page);
  await open(page, '/uc/safe');
  const keys = page.getByRole('region', { name: 'Passkeys', exact: true });
  await expect(keys.getByRole('button', { name: 'Add passkey', exact: true })).toBeVisible();
  await expect(keys).toContainText('Added');
  await expect(keys.getByRole('button', { name: /^Remove passkey / })).toHaveCount(1);
  const seats = page.getByRole('region', { name: 'Where you’re signed in', exact: true });
  await expect(seats.getByRole('button', { name: /^Sign out the session last active / })).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Sign out everywhere', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Authenticator app', exact: true })).toBeVisible();
  await expect(page.getByTestId('acct')).not.toContainText('Status is not available here');
  expect(await pageWords(page)).not.toMatch(forbidden);
  // Raw session and passkey codes are not drawn on screen (they stay in the accessible names), and a session reads by
  // when it was last active, not by its id.
  const visibleIds = await page
    .locator('[data-testid="identity-sessions__ref"], [data-testid="security__rows"] [data-testid="security__ref"]')
    .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().width > 2).length);
  expect(visibleIds).toBe(0);
  expect(await seats.innerText()).not.toMatch(/11111111|22222222/);
  await shootBoth(page, 'security-loaded');
  // Per-session sign-out asks first.
  await seats
    .getByRole('button', { name: /^Sign out the session last active / })
    .first()
    .click();
  await expect(page.getByRole('dialog')).toContainText('Sign out this session?');
  await page.getByRole('dialog').getByRole('button', { name: 'Sign out this session' }).waitFor();
  await snap(page, 'security-dialog');
  expect(errors).toEqual([]);
});

test('security: empty and error states', async ({ page }) => {
  const errors = watch(page);
  await mock(page, {
    'webauthn.list': () => [],
    listSessions: () => noSessions(),
    'apiKeys.list': () => [],
  });
  await open(page, '/uc/safe');
  const keys = page.getByRole('region', { name: 'Passkeys', exact: true });
  await expect(keys).toContainText('No passkeys yet');
  await expect(keys.getByRole('button', { name: 'Add passkey', exact: true })).toBeVisible();
  await expect(page.getByTestId('identity-sessions')).toContainText('No active sessions');
  await shootBoth(page, 'security-empty');
  const failed = await page.context().newPage();
  await mock(failed, { 'webauthn.list': 'refuse', listSessions: 'refuse' });
  await failed.goto('/uc/safe');
  await failed.getByTestId('acct').waitFor();
  await expect(
    failed.getByRole('region', { name: 'Passkeys', exact: true }).getByRole('button', { name: /try again|retry/i }),
  ).toBeVisible();
  await shootBoth(failed, 'security-error');
  expect(errors).toEqual([]);
});

test('security: loading state', async ({ page }) => {
  const api = await mock(page, { 'webauthn.list': null, listSessions: null });
  await open(page, '/uc/safe');
  await expect(page.getByRole('region', { name: 'Passkeys', exact: true })).toBeVisible();
  await shootBoth(page, 'security-loading');
  await api.release();
  await expect(page.getByRole('region', { name: 'Passkeys', exact: true })).toContainText('Added');
});

for (const [tier, tag, status] of [
  ['none', 'Not verified', 'working'],
  ['basic', 'Basic', 'filled'],
  ['full', 'Full', 'filled'],
]) {
  test(`verification: level "${tag}" as a big figure, then the request form, in plain words`, async ({ page }) => {
    const errors = watch(page);
    await mock(page, { 'kyc.status': () => kyc(tier, tier === 'none' ? [] : [kycRecord()]) });
    await open(page, '/verification');
    const level = page.getByTestId('verification__level-tag');
    await expect(level).toHaveText(tag);
    await expect(level).toHaveAttribute('data-status', status);
    // The level is drawn as the kit's figure, larger than the words around it.
    const sizeOf = (locator) => locator.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
    expect(await sizeOf(level)).toBeGreaterThan(await sizeOf(page.getByTestId('verification__request')));
    // Order: level above the request form in the primary column, with requests beside them in the split column at 1440×900.
    const box = (selector) => page.locator(selector).boundingBox();
    const [tierBox, formBox, recordsBox] = [
      await box('[data-testid="verification__tier"]'),
      await box('[data-testid="verification__request"]'),
      await box('[data-testid="verification__records"]'),
    ];
    expect(Math.round(tierBox.y)).toBeLessThan(Math.round(formBox.y));
    expect(Math.round(recordsBox.x)).toBeGreaterThanOrEqual(Math.round(formBox.x + formBox.width));
    await expect(page.getByTestId('verification__request')).toContainText(
      'Sending this asks for a review. It doesn’t change your level unless it’s approved.',
    );
    await expect(page.getByTestId('acct')).not.toContainText('Submitting does not approve');
    // Only levels above the current one can be asked for, and the orphan "Read current records" button is gone.
    const asks = { none: ['Basic', 'Full', 'Institutional'], basic: ['Full', 'Institutional'], full: ['Institutional'] };
    expect(await page.getByTestId('verification__request').locator('select option').allTextContents()).toEqual(asks[tier]);
    await expect(page.getByRole('button', { name: 'Read current records' })).toHaveCount(0);
    await expect(page.getByTestId('verification__request').locator('a[data-testid="text-link"]')).toHaveAttribute('href', '/support');
    expect(await pageWords(page)).not.toMatch(forbidden);
    await shootBoth(page, `verification-${tier}`);
    expect(errors).toEqual([]);
  });
}

/** The desk's look on the settings panel (issue 14308): computed styles, read in the page. */
const deskLook = (page) =>
  page.evaluate(() => {
    const css = (node) => getComputedStyle(node);
    // A shadow or rim shows when any colour in it is not fully transparent.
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
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page, '/verification');
    await expect(page.getByTestId('verification__level-tag')).toHaveText('Basic');
    const look = await deskLook(page);
    // A tile: the panel's fill, no edge of its own.
    expect(look.frameEdge).toBe('rgba(0, 0, 0, 0)');
    expect(look.frameFill).toBe(look.panelFill);
    // The open section: a raised pill, with no accent bar beside it or under it.
    expect(look.openBars).toEqual(['0px', '0px']);
    expect(look.openFill).not.toBe('rgba(0, 0, 0, 0)');
    // The room's panels draw no rim, lip or shadow, as the desk's tiles draw none.
    expect(look.surfaces).toBeGreaterThan(0);
    expect(look.rimmed).toBe(0);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('verification__request').getByLabel('Country code').fill('DE');
  await page.getByRole('button', { name: 'Review request' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Review your request');
  const dialogLook = await dialog.evaluate((node) => {
    const css = getComputedStyle(node);
    const title = getComputedStyle(node.querySelector('.lt-sheet-title'));
    return { edge: css.borderTopColor, title: [Math.round(parseFloat(title.fontSize)), title.fontWeight] };
  });
  // The desk's settings window: no edge, its title 13px bold.
  expect(dialogLook.edge).toBe('rgba(0, 0, 0, 0)');
  expect(dialogLook.title).toEqual([13, '700']);
  await snap(page, 'verification-review-1440x900');
  expect(errors).toEqual([]);
});

test('verification: empty and error states', async ({ page }) => {
  await mock(page, { 'kyc.status': () => kyc('none', []) });
  await open(page, '/verification');
  await expect(page.getByTestId('verification__records')).toContainText('No requests yet');
  await shootBoth(page, 'verification-empty');
  const failed = await page.context().newPage();
  await mock(failed, { 'kyc.status': 'refuse' });
  await failed.goto('/verification');
  await failed.getByTestId('acct').waitFor();
  await expect(failed.getByTestId('verification__list')).toContainText(/Couldn.t|can.t|try again/i);
  await shootBoth(failed, 'verification-error');
});

test('verification: loading state', async ({ page }) => {
  const api = await mock(page, { 'kyc.status': null });
  await open(page, '/verification');
  await shootBoth(page, 'verification-loading');
  await api.release();
  await expect(page.getByTestId('verification__level-tag')).toHaveText('Basic');
});

test('display: dark only, the general choices save to this device, no internal words', async ({ page }) => {
  const errors = watch(page);
  await mock(page);
  await open(page, '/view');
  const body = page.getByTestId('acct-body');
  await expect(body.getByRole('heading', { level: 1, name: 'Display' })).toBeVisible();
  // Dark only: no theme choice at all.
  await expect(body.getByLabel('Theme')).toHaveCount(0);
  await expect(body).not.toContainText('Light');
  await expect(body).not.toContainText('Match device');
  // Settings that change nothing in the new screens are not offered.
  await expect(body).not.toContainText(/Chart on phone|Daily chart|working orders|old fills|confirm before|Favorites view/i);
  // Only languages with written copy are a real choice.
  expect(await body.getByRole('combobox', { name: 'Language', exact: true }).locator('option').count()).toBeLessThanOrEqual(4);
  // The general choices.
  const language = body.getByRole('combobox', { name: 'Language', exact: true });
  const upColour = body.getByRole('combobox', { name: 'Up colour', exact: true });
  const mode = body.getByRole('group', { name: 'Default view', exact: true });
  const hide = body.getByRole('checkbox', { name: 'Hide balance values', exact: true });
  const currency = body.getByRole('combobox', { name: 'Display currency', exact: true });
  const zone = body.getByRole('combobox', { name: 'Time zone', exact: true });
  for (const control of [language, upColour, mode, hide, currency, zone]) await expect(control).toBeVisible();
  await upColour.selectOption('red');
  await mode.getByRole('button', { name: 'Pro', exact: true }).click();
  await hide.check();
  await zone.selectOption('UTC+8');
  const saved = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), preferenceKey));
  expect(saved).toMatchObject({ upColor: 'red', layoutMode: 'pro', hideBalances: true, timeZone: 'UTC+8', theme: 'dark' });
  expect(await body.innerText()).not.toMatch(forbidden);
  await shootBoth(page, 'display-loaded');
  await body.getByRole('button', { name: 'Restore defaults' }).click();
  const restored = JSON.parse(await page.evaluate((key) => localStorage.getItem(key), preferenceKey));
  // The app opens in Simple, so Restore defaults puts the default view back to Simple.
  expect(restored).toMatchObject({ upColor: 'green', layoutMode: 'simple', hideBalances: false, theme: 'dark' });
  expect(errors).toEqual([]);
});

test('keyboard: Tab reaches the sub-nav links first and the focus ring shows', async ({ page }) => {
  await mock(page);
  await open(page, '/uc/safe');
  await page.locator('[data-testid="harness-bar"] a').last().focus();
  await page.keyboard.press('Tab');
  const focused = await page.evaluate(() => ({
    text: document.activeElement?.textContent,
    outline: getComputedStyle(document.activeElement).outlineStyle,
  }));
  expect(focused.text).toBe('Account');
  expect(focused.outline).toBe('solid');
});
