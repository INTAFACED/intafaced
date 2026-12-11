import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activityPage,
  activityRow,
  alertList,
  balances,
  emptyBalances,
  establishedActivity,
  holdings,
  hourlyCandles,
  kycAnswer,
  markets,
  passkeyList,
  tickers,
  trpc,
} from '../../../shared/wire.fixtures.mjs';

const shots = process.env.HOME_SHOTS ?? join(tmpdir(), 'intafaced-home-shots');
mkdirSync(shots, { recursive: true });
const reference = process.env.HOME_REFERENCE;

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle/i;
const moneyShape = /^[−+]?[$]?[\d,]+(\.\d+)?[%A-Z ]*$|^—$|^••••$/;

const TRADING_OWNER = '0x00000000000000000000000000000000000000a1';
const venueWallets = (
  connections = [
    {
      address: TRADING_OWNER,
      chainId: 84532,
      connectedAt: '2026-11-01T00:00:00.000Z',
      expiresAt: '2026-12-01T00:00:00.000Z',
      status: 'live',
      holdsKey: false,
    },
  ],
) => ({ connections });
const venueBalances = (...totals) => ({
  venueId: 'test-venue',
  asOf: '2026-11-23T00:00:00.000Z',
  value: totals.map((total) => ({ asset: 'USDC', free: total, locked: '0', total })),
});
const venueFills = (...fills) => ({
  venueId: 'test-venue',
  asOf: '2026-11-23T00:00:00.000Z',
  value: fills.map((n) => ({
    fillId: `fill-${n}`,
    venueClientOrderId: null,
    symbol: 'BTC/USDC',
    side: 'buy',
    price: '42',
    amount: '0.001',
    role: 'taker',
    venueFee: '0.01',
    builderFee: '0',
    feeAsset: 'USDC',
    realisedPnl: null,
    filledAt: '2026-11-22T00:00:00.000Z',
  })),
});
const VENUE_OFF = { status: 404, json: { code: 'NotFound', message: 'the user-venue door is off', intafacedCode: 'trade.user_venue_off' } };
const defaults = {
  'venue/market-states': VENUE_OFF,
  'venue/tickers': VENUE_OFF,
  markets: () => markets,
  tickers: () => tickers(),
  balance: () => balances(),
  ohlcv: (symbol) => hourlyCandles(symbol),
  kyc: () => kycAnswer('basic'),
  passkeys: () => passkeyList(1),
  alerts: () => alertList(),
  activity: () => establishedActivity(),
  venueWallets: () => venueWallets(),
  ownWallet: () => ({ provider: null, wallet: null, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } }),
  'venue/balances': () => venueBalances('25'),
  'venue/fills': () => venueFills(),
  homeConfig: () => ({ workListCap: 5, workListOrder: null, searchResultCap: null, recentActivityLimit: 3, revision: 1 }),
  'work:identity': () => ({ items: [] }),
  'work:bank': () => ({ items: [] }),
  'work:pay': () => ({ items: [] }),
};
const procedures = {
  'kyc.status': 'kyc',
  'webauthn.list': 'passkeys',
  'notify.alerts': 'alerts',
  'activity.list': 'activity',
  'home.config': 'homeConfig',
  'venueWallet.status': 'venueWallets',
  'embeddedWallet.status': 'ownWallet',
};
const verifyItem = {
  id: 'verification:u-new',
  kind: 'verification',
  source: 'identity',
  severity: 'action',
  titleKey: 'identity.verification.start',
  link: '/verification',
};
const newAccount = {
  balance: emptyBalances,
  kyc: () => kycAnswer('none'),
  passkeys: () => passkeyList(0),
  alerts: () => alertList([]),
  activity: () => activityPage([]),
  venueWallets: () => venueWallets([]),
  'work:identity': () => ({ items: [verifyItem] }),
};
function asked(page, input) {
  if (!page || !Array.isArray(page.items)) return page;
  const items = page.items.filter((item) => !input.kind || input.kind.includes(item.kind));
  return { ...page, items: input.limit ? items.slice(0, input.limit) : items };
}
async function mock(page, overrides = {}) {
  await page.addInitScript(() => {
    const key = 'intafaced.customer.view.v1';
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!('layoutMode' in saved)) localStorage.setItem(key, JSON.stringify({ ...saved, layoutMode: 'simple' }));
  });
  const served = { ...defaults, ...overrides };
  const held = [];
  const seen = [];
  const answer = (route, value, arg, wrap = (data) => data) => {
    if (value === 'error') return route.fulfill({ status: 500, body: 'no' });
    if (value && typeof value === 'object' && 'status' in value && 'json' in value)
      return route.fulfill({ status: value.status, json: value.json });
    return route.fulfill({ status: 200, json: wrap(typeof value === 'function' ? value(arg) : value) });
  };
  await page.route('**/api/*/trpc/**', async (route) => {
    const [prefix, rest] = new URL(route.request().url()).pathname.split('/trpc/');
    const procedure = decodeURIComponent(rest);
    const name = procedure === 'workItems.list' ? `work:${prefix.split('/').at(-1)}` : procedures[procedure];
    seen.push(procedure);
    if (!name || !(name in served)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    const input = JSON.parse(new URL(route.request().url()).searchParams.get('input') ?? '{}');
    const wrap = name === 'activity' ? (data) => trpc(asked(data, input)) : trpc;
    if (served[name] === null) return void held.push({ route, name, arg: input, wrap });
    return answer(route, served[name], input, wrap);
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\//, '');
    const name = path.startsWith('ohlcv/') ? 'ohlcv' : path === 'account/balance' ? 'balance' : path;
    const arg = name === 'ohlcv' ? decodeURIComponent(path.slice('ohlcv/'.length)) : undefined;
    seen.push(path);
    if (!(name in served)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    if (served[name] === null) return void held.push({ route, name, arg });
    return answer(route, served[name], arg);
  });
  return {
    seen,
    release: async (replacement = {}) => {
      for (const name of Object.keys(served)) if (served[name] === null) served[name] = replacement[name] ?? defaults[name];
      for (const { route, name, arg, wrap } of held.splice(0)) await answer(route, served[name], arg, wrap);
    },
  };
}
const open = async (page) => {
  await page.goto('/');
  await page.getByTestId('if-home').waitFor();
};
const heroText = (page) =>
  page.locator('[data-slot="hero-number"]').evaluate((node) => {
    const figure = node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? node.firstElementChild?.textContent ?? '';
    return figure.trim();
  });
const expectHero = (page, text) => expect.poll(() => heroText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const token = (page, name) =>
  page.evaluate((n) => parseFloat(getComputedStyle(document.querySelector('.lt-room')).getPropertyValue(n)), name);
const tokenColour = (page, name, property = 'color') =>
  page.evaluate(
    ([n, p]) => {
      const probe = document.createElement('span');
      probe.style[p] = `var(${n})`;
      document.querySelector('.lt-room').append(probe);
      const colour = getComputedStyle(probe)[p];
      probe.remove();
      return colour;
    },
    [name, property],
  );
const box = async (page, selector) => await page.locator(selector).first().boundingBox();
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));

test('ready state at 1440x900: layout, words, keyboard path, numbers', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && !/status of 404/.test(message.text()) && errors.push(message.text()));
  await mock(page);
  await open(page);
  const home = page.getByTestId('if-home');
  await expect(page.getByTestId('home-label')).toContainText('Est. total value');

  const cents = (value) => {
    const [whole, fraction = ''] = value.split('.');
    return BigInt(whole + fraction.padEnd(2, '0'));
  };
  const sum = holdings.reduce((total, row) => total + cents(row.usdValue), 0n);
  const expected = `$${(sum / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(sum % 100n).toString().padStart(2, '0')}`;
  await expectHero(page, expected);
  expect(expected).toBe('$12,481.29');
  await expect(page.getByTestId('home-change')).toContainText('+$206.29');
  await expect(page.getByTestId('home-change')).toContainText('+1.68%');
  await expect(page.getByTestId('home-change')).toContainText('Today, from price moves');

  expect(await texts(page.locator('[data-testid="home-actions"] > *'))).toEqual(['Buy', 'Sell', 'Convert', 'Send', 'Receive']);
  await expect(page.getByTestId('home-actions').locator('a.lt-button-primary')).toHaveText('Buy');
  expect(await page.getByTestId('home-actions').locator('a.lt-button-primary').count()).toBe(1);
  await expect(page.getByTestId('home-actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/buy');
  await expect(page.getByTestId('home-actions').locator('a').nth(1)).toHaveAttribute('href', '/trade/buy?side=sell');
  const color = (selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).color);
  expect(await color('[data-testid="home-actions"] a.lt-button-primary')).toBe(await tokenColour(page, '--lit-primary-fg'));
  expect(Math.round((await page.getByTestId('home-actions').locator('a').first().boundingBox()).height)).toBe(
    await token(page, '--lit-control-h'),
  );

  const stack = page.getByTestId('volt-stack');
  await expect(stack.locator('a[href="/money#cash"]')).toContainText('Cash');
  await expect(stack.locator('a[href="/money#cash"]')).toContainText('$4,100.00');
  await expect(stack.locator('a[href="/money#crypto"]')).toContainText('Crypto');
  await expect(stack.locator('a[href="/money#crypto"]')).toContainText('$8,381.29');

  const cards = page.getByTestId('home-card');
  expect(await cards.count()).toBe(4);
  expect(await texts(page.getByTestId('home-card__ticker'))).toEqual(['BTC', 'ETH', 'IFC', 'SOL']);
  await expect(cards.first()).toContainText('$67,812.40');
  await expect(cards.first()).toContainText('+2.75%');
  await expect(cards.nth(2)).toContainText('−2.14%');
  await expect(cards.first()).toHaveAttribute('href', '/coin/BTC');
  expect(await page.getByTestId('home-card').locator('.lt-spark .lt-chart-line').count()).toBe(4);

  expect(await texts(page.getByTestId('home-pill'))).toEqual([
    'DOGE −4.94%',
    'BTC +2.75%',
    'XRP +2.15%',
    'IFC −2.14%',
    'SOL +1.75%',
    'ETH +1.59%',
  ]);
  expect(
    await page
      .getByTestId('home-pill')
      .locator('[data-arrow]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.arrow)),
  ).toEqual(['down', 'up', 'up', 'down', 'up', 'up']);
  expect((await page.getByTestId('home-pill').first().locator('.lt-arrow').boundingBox()).width).toBeGreaterThan(0);
  await expect(page.getByTestId('home-change').locator('.lt-arrow-up')).toHaveCount(1);

  const box = async (selector) => await page.locator(selector).first().boundingBox();

  await expect(page.getByTestId('home-yours').getByTestId('home-watch__head').locator('h2')).toHaveText('Your crypto');
  expect(await texts(page.getByTestId('home-yours').getByTestId('home-watch__ticker'))).toEqual(['BTC · Bitcoin', 'ETH · Ethereum']);
  expect(await texts(page.getByTestId('home-yours').locator('[data-slot="amount"]'))).toEqual(['0.1 BTC', '0.5 ETH']);
  expect(await texts(page.getByTestId('home-yours').locator('[data-slot="money"]'))).toEqual(['$6,781.24', '$1,600.05']);
  expect(await texts(page.getByTestId('home-yours').locator('[data-slot="pct"]'))).toEqual(['+2.75%', '+1.59%']);
  await expect(page.getByTestId('home-yours').getByTestId('home-watch__row').first()).toHaveAttribute('href', '/coin/BTC');
  expect((await box('[data-testid="home-yours"]')).y).toBeLessThan((await box('[data-testid="home-watch"]')).y);

  await expect(page.getByTestId('home-fresh')).toHaveText(/^Prices updated \d\d:\d\d$/);

  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Popular');
  expect(await texts(page.getByTestId('home-watch').getByTestId('home-watch__ticker'))).toEqual(['XRP', 'DOGE']);

  expect(Math.round((await box('[data-testid="if-home"] .lt-room')).width)).toBe(1224);
  expect(Math.round((await box('[data-testid="home-main"]')).width)).toBe(726);
  expect(Math.round((await box('[data-testid="home-side"]')).width)).toBe(342);
  const tiles = await page
    .getByTestId('home-cards')
    .locator(':scope > *')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map(({ x, y, width, height }) => ({ x, y, width, height })));
  const row = await box('[data-testid="home-cards"]');
  const gap = await token(page, '--lit-gap-item');
  expect(tiles.map((tile) => Math.round(tile.width))).toEqual(Array(4).fill(Math.round((row.width - 3 * gap) / 4)));
  expect(new Set(tiles.map((tile) => Math.round(tile.height))).size).toBe(1);
  const card = tiles[0];
  expect((await box('[data-testid="home-side"]')).y).toBeCloseTo((await box('[data-testid="home-label"]')).y, 0);
  const heroStyle = await page
    .locator('[data-slot="hero-number"]')
    .evaluate((node) => getComputedStyle(node).fontSize + '/' + getComputedStyle(node).lineHeight);
  const heroSize = await token(page, '--lit-type-hero-size');
  expect(heroStyle).toBe(`${heroSize}px/${heroSize}px`);
  expect(tiles.every((tile) => Math.round(tile.y) === Math.round(card.y))).toBe(true);
  expect(Math.round(row.y + row.height)).toBe(Math.round(card.y + card.height));
  const fold = 900 - 28;
  const actionsBox = await box('[data-testid="home-actions"]');
  expect(actionsBox.y + actionsBox.height).toBeLessThanOrEqual(fold);
  const needsBox = await box('[data-region="needs-you"]');
  expect(needsBox.y + needsBox.height).toBeLessThanOrEqual(fold);
  const stackBox = await box('[data-testid="volt-stack"]');
  expect(stackBox.y).toBeLessThanOrEqual(fold);
  expect(card.y - (stackBox.y + stackBox.height)).toBeLessThanOrEqual(3 * (await token(page, '--lit-gap-section')));

  const ys = await page.evaluate(() =>
    [
      '[data-slot="hero-number"]',
      '[data-testid="home-change"]',
      '[data-testid="home-actions"]',
      '[data-testid="volt-stack"]',
      '[data-testid="home-cards"]',
    ].map((selector) => document.querySelector(selector).getBoundingClientRect().top),
  );
  expect([...ys].sort((a, b) => a - b)).toEqual(ys);

  await expect(page.getByTestId('home-started')).toHaveCount(0);
  expect(await texts(page.getByTestId('home-activity__kind'))).toEqual(['Trade', 'Trade', 'Deposit']);
  expect(await texts(page.getByTestId('home-activity__amount'))).toEqual(['+0.1 BTC', '−6,700 USDT', '+10,000 USDT']);
  await expect(page.getByTestId('home-activity__when').first()).toHaveText('13 Oct, 12:00');
  await expect(page.getByRole('heading', { name: 'Learn' })).toBeVisible();
  expect(await page.getByTestId('home-learn__card').count()).toBe(3);

  expect(await home.innerText()).not.toMatch(forbidden);
  for (const value of await texts(page.locator('[data-money], [data-slot="money"]')))
    expect(value, `money shape: ${value}`).toMatch(moneyShape);

  await page.getByTestId('harness-bar').locator('a').last().focus();
  const ring = await tokenColour(page, '--lit-focus');
  const path = [];
  for (let step = 0; step < 70; step++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const node = document.activeElement;
      const style = getComputedStyle(node);
      return {
        name: node.getAttribute('aria-label') ?? node.textContent.trim().replace(/\s+/g, ' ').slice(0, 24),
        href: node.getAttribute('href'),
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        inside: Boolean(node.closest('[data-testid="if-home"]')),
      };
    });
    if (!stop.inside) break;
    expect(stop.outline, `focus ring on ${stop.name}`).toBe(`solid 2px ${ring}`);
    path.push(stop);
  }
  expect(path.map((stop) => stop.name).slice(0, 12)).toEqual([
    'Customise Home',
    'All notices',
    'Hide balances',
    'How the total is worked out',
    'Assets',
    'About this change',
    'Named spaces not included',
    'Buy',
    'Sell',
    'Convert',
    'Send',
    'Receive',
  ]);
  expect(path[4].href).toBe('/money');
  expect(path.slice(12, 14).map((stop) => stop.href)).toEqual(['/money#crypto', '/money#cash']);
  const cardStops = path.slice(14, 22);
  expect(cardStops.filter((stop) => stop.href).map((stop) => stop.href)).toEqual(['/coin/BTC', '/coin/ETH', '/coin/IFC', '/coin/SOL']);
  expect(cardStops.filter((stop) => !stop.href).map((stop) => stop.name)).toEqual([
    'Add BTC to watchlist',
    'Add ETH to watchlist',
    'Add IFC to watchlist',
    'Add SOL to watchlist',
  ]);
  expect(path[22].name).toBe('About top movers');
  expect(path.slice(23, 29).map((stop) => stop.href)).toEqual([
    '/coin/DOGE',
    '/coin/BTC',
    '/coin/XRP',
    '/coin/IFC',
    '/coin/SOL',
    '/coin/ETH',
  ]);
  expect(path.slice(29, 30).map((stop) => stop.href)).toEqual(['/money/activity']);
  expect(path.slice(30, 33).every((stop) => stop.href?.startsWith('/money/activity/'))).toBe(true);
  expect(path.slice(33, 37).map((stop) => stop.href)).toEqual(Array(4).fill('/academy'));
  expect(path.slice(37, 39).map((stop) => stop.href)).toEqual(['/coin/BTC', '/coin/ETH']);
  expect(
    path
      .slice(39)
      .filter((stop) => stop.href)
      .map((stop) => stop.href),
  ).toEqual(['/coin/XRP', '/coin/DOGE']);
  expect(path.slice(39).filter((stop) => !stop.href).length).toBe(2);

  await expect(page.getByTestId('home-label')).toContainText('USDT and USDC count as 1 USD');
  await page.getByTestId('home-label').getByTestId('if-tip').hover();
  const openTip = page.getByTestId('home-label').locator('.lit-tip[data-open] .lit-tip__bubble');
  await expect(openTip).toBeVisible();
  expect((await openTip.boundingBox()).y).toBeGreaterThanOrEqual(56);
  await page.mouse.move(0, 0);
  await expect(page.locator('.lit-tip[data-open]')).toHaveCount(0);
  await page.getByTestId('home-label').getByTestId('if-tip').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('home-label').locator('.lit-tip[data-open] .lit-tip__bubble')).toBeVisible();

  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, 'home-1440x900.png') });
  await page.screenshot({ path: join(shots, 'home-1440-full.png'), fullPage: true });
  expect(errors).toEqual([]);

  if (reference) {
    const ours = readFileSync(join(shots, 'home-1440x900.png')).toString('base64');
    const theirs = readFileSync(reference).toString('base64');
    const compare = await page.context().newPage();
    await compare.setViewportSize({ width: 1440 + 460, height: 940 });
    await compare.setContent(`<body style="margin:0;background:rgb(0 0 0);color:rgb(144 144 144);font:12px sans-serif;display:flex;gap:16px;padding:16px">
      <figure style="margin:0"><img src="data:image/png;base64,${ours}" style="width:1440px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">INTAFACED (local test, mocked data)</figcaption></figure>
      <figure style="margin:0"><img src="data:image/jpeg;base64,${theirs}" style="height:900px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">Reference: OKX App Store poster, home-3.jpeg</figcaption></figure></body>`);
    await compare.screenshot({ path: join(shots, 'side-by-side-home-3.png') });
    await compare.close();
  }
});

test('responsive: no horizontal page scroll at 1280x800 and 390x844', async ({ page }) => {
  await mock(page);
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1180, height: 800 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page);
    await expect(page.getByTestId('home-card').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="if-home"] *')]
        .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
        .slice(0, 4)
        .map((node) => node.className || node.tagName),
    );
    expect(overflow, `${size.width}px, too wide: ${wide.join(' | ')}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(shots, `home-${size.width}x${size.height}.png`), fullPage: size.width < 800 });
  }
});

test('hidden balances show bullets, prices stay, and the choice is remembered', async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole('button', { name: 'Hide balances' }).click();
  await expect(page.getByRole('button', { name: 'Show balances' })).toBeVisible();
  await expectHero(page, '$••••');
  expect(await texts(page.getByTestId('volt-stack').locator('[data-slot="money"]'))).toEqual(['••••', '••••']);
  await expect(page.getByTestId('home-change').locator('[data-slot="change-text"]')).toContainText('••••');
  await expect(page.getByTestId('home-change')).not.toContainText('206');
  await expect(page.getByTestId('home-card__price').first()).toHaveText('$67,812.40');
  expect(
    await texts(page.locator('[data-testid="home-yours"] [data-slot="money"], [data-testid="home-yours"] [data-slot="amount"]')),
  ).toEqual(['••••', '••••', '••••', '••••']);
  for (const value of await texts(page.locator('[data-money], [data-slot="money"]'))) expect(value).toMatch(moneyShape);
  await page.screenshot({ path: join(shots, 'home-state-hidden.png') });
  await page.reload();
  await expectHero(page, '$••••');
  await page.getByRole('button', { name: 'Show balances' }).click();
  await expectHero(page, '$12,481.29');
});

test('loading shows final-size skeletons and nothing moves when data arrives', async ({ page }) => {
  const api = await mock(page, { balance: null, markets: null, tickers: null, ohlcv: null });
  await open(page);
  await expect(page.locator('.lt-ghost[data-busy] .lt-ghost-item').first()).toBeVisible();
  expect(await page.getByTestId('home-cards').locator('.lt-ghost[data-ghost="grid"] .lt-ghost-item').count()).toBe(4);
  const hero = await page.getByTestId('home-total').locator('.lt-ghost[data-ghost="figure"] .lt-ghost-item').boundingBox();
  const heroLine = await box(page, '[data-testid="home-total"]');
  expect([Math.round(hero.width), Math.round(hero.height)]).toEqual([
    Math.round(heroLine.width * 0.6),
    Math.round((await token(page, '--lit-type-hero-size')) * 1.6),
  ]);
  await expect(page.locator('.lit-stack[data-loading]')).toBeVisible();
  const layout = () =>
    page.evaluate(() =>
      [
        '[data-testid="home-actions"]',
        '.lit-stack',
        '[data-testid="home-cards"]',
        '[data-testid="home-pills"]',
        ':is([data-testid="home-watch"], [data-testid="home-yours"])',
      ].map((selector) => Math.round(document.querySelector(selector).getBoundingClientRect().top)),
    );
  const before = await layout();
  const heights = () =>
    page.evaluate(() =>
      ['[data-region="hero"]', '[data-testid="home-cards"]'].map((selector) =>
        Math.round(document.querySelector(selector).getBoundingClientRect().height),
      ),
    );
  const beforeHeights = await heights();
  const ghostColour = await page
    .locator(':is([data-testid="home-watch"], [data-testid="home-yours"]) .lt-ghost-item')
    .first()
    .evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(ghostColour).toBe(await tokenColour(page, '--lit-solid-bg-raised', 'backgroundColor'));
  expect(ghostColour).not.toBe(await page.locator('[data-region="watching"]').evaluate((node) => getComputedStyle(node).backgroundColor));
  await page.screenshot({ path: join(shots, 'home-state-loading.png') });
  await api.release();
  await expectHero(page, '$12,481.29');
  await expect(page.getByTestId('home-card__price').first()).toBeVisible();
  expect(await layout()).toEqual(before);
  expect(await heights()).toEqual(beforeHeights);
  expect(await page.locator('.lt-ghost').count()).toBe(0);
});

test('empty portfolio: zero is shown once, with one plain line and a way to start', async ({ page }) => {
  await mock(page, { balance: emptyBalances });
  await open(page);
  await expectHero(page, '$0.00');
  await expect(page.getByTestId('home-note')).toHaveText(
    'Your account is empty. Add money to get started, or receive coins from someone on INTAFACED.',
  );
  await expect(page.getByTestId('volt-stack')).toHaveCount(0);
  await expect(page.getByTestId('home-yours')).toContainText('Coins you hold show here.');
  expect(await texts(page.locator('[data-testid="home-actions"] > *'))).toEqual(['Add money', 'Receive', 'Buy']);
  await expect(page.getByTestId('home-actions').locator('a.lt-button-primary')).toContainText('Add money');
  await expect(page.getByTestId('home-actions').locator('a').first()).toHaveAttribute('href', '/uc/recharge');
  await expect(page.getByTestId('home-card').first()).toBeVisible();
  await page.screenshot({ path: join(shots, 'home-state-empty.png') });
});

test('a brand-new account: Get started, honest empty panels, a filled Simple Home', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await mock(page, newAccount);
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.getByRole('heading', { name: 'Get started' })).toBeVisible();
  await expect(started.getByTestId('home-started__count')).toHaveText('1 of 5 done');
  expect(await texts(started.getByTestId('home-started__title'))).toEqual([
    'Create your account',
    'Secure your account',
    'Add money',
    'Make your first trade',
    'Set a price alert',
  ]);
  expect(
    await started.locator('a[data-testid="home-started__row"]').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href'))),
  ).toEqual(['/uc/account', '/uc/safe', '/uc/recharge', '/trade/buy', '/notifications?view=alerts']);
  expect(await started.locator('a[data-status="done"]').evaluateAll((nodes) => nodes.map((node) => node.dataset.step))).toEqual([
    'register',
  ]);
  await expectHero(page, '$0.00');
  await expect(page.locator('[data-testid="home-activity"], [data-testid="home-main"] [data-slot="state-block"]')).toContainText(
    'No activity',
  );
  await expect(page.getByTestId('home-yours')).toContainText('Coins you hold show here.');
  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Popular');
  await expect(page.getByTestId('home-side__empty--hint')).toHaveText('Star a coin to build your own watchlist.');
  expect(await page.getByTestId('home-pill').count()).toBe(6);
  await expect(page.getByRole('heading', { name: 'Learn' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open Academy' })).toHaveAttribute('href', '/academy');
  expect(await page.getByTestId('if-home').innerText()).not.toMatch(forbidden);
  const top = (selector) =>
    page
      .locator(selector)
      .first()
      .boundingBox()
      .then((box) => box.y);
  expect(Math.abs((await top('[data-testid="home-started"]')) - (await top('[data-testid="home-label"]')))).toBeLessThan(2);
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, 'home-new-account-1440x900.png') });
  await page.screenshot({ path: join(shots, 'home-new-account-full.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('Get started reads the real answers: done, and "not done" until proven', async ({ page }) => {
  await mock(page, {
    balance: emptyBalances,
    passkeys: () => passkeyList(1),
    alerts: () => alertList([]),
    activity: () => activityPage([]),
    'venue/balances': () => venueBalances('50'),
  });
  await open(page);
  const started = page.getByTestId('home-started');
  const state = (step) => started.locator(`[data-step="${step}"]`).getAttribute('data-status');
  await expect.poll(() => state('secure')).toBe('done');
  expect(await state('deposit')).toBe('done');
  expect(await state('trade')).toBe('todo');
  await expect(started.locator('[data-step="secure"]')).toContainText('Done');
  await expect(started.getByTestId('home-started__count')).toHaveText('3 of 5 done');
  expect(await started.getByTestId('home-started__bar').locator('[data-on="true"]').count()).toBe(3);
  await page.screenshot({ path: join(shots, 'home-started-partial.png') });
});

test('a step that cannot be read is never shown as done', async ({ page }) => {
  await mock(page, { ...newAccount, passkeys: 'error' });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="secure"]')).toHaveAttribute('data-status', 'unknown');
  await expect(started.locator('[data-step="secure"]')).toContainText('Couldn’t check');
  await expect(started.locator('a[data-status="done"]')).toHaveCount(1);
  await expect(started.locator('[data-step="register"]')).toHaveAttribute('data-status', 'done');
  await expect(started.getByTestId('home-started__count')).toHaveText('1 of 5 done');
});

test("an old trade still counts: Get started follows the bank's cursor past a window with no match", async ({ page }) => {
  await mock(page, {
    ...newAccount,
    activity: (input) => (input?.cursor ? activityPage([activityRow('trade', 'out', '50')]) : activityPage([], 'next-window')),
  });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'done');
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'todo');
});

test('a first trade the venue reports on the trading account is done, and a venue that gives no answer is unknown', async ({ page }) => {
  await mock(page, { ...newAccount, venueWallets: () => venueWallets(), 'venue/fills': () => venueFills(1) });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'done');
  await page.unrouteAll();
  await mock(page, { ...newAccount, venueWallets: () => venueWallets(), 'venue/fills': () => venueFills() });
  await page.reload();
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'todo');
  await page.unrouteAll();
  await mock(page, { ...newAccount, venueWallets: () => venueWallets(), 'venue/fills': 'error' });
  await page.reload();
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'unknown');
});

test('Add money follows the venue: a ledger deposit alone is not done, and a venue that gives no answer is unknown', async ({ page }) => {
  await mock(page, {
    ...newAccount,
    venueWallets: () => venueWallets(),
    'venue/balances': () => venueBalances('0'),
    activity: () => activityPage([activityRow('deposit', 'in', '50')]),
  });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'todo');
  await page.unrouteAll();
  await mock(page, { ...newAccount, venueWallets: () => venueWallets(), 'venue/balances': 'error' });
  await page.reload();
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'unknown');
});

test('before verification the bank refuses the history: that reads as "not yet", any other refusal as unknown', async ({ page }) => {
  const refusal = (message) => ({ status: 403, json: { error: { message, code: -32003, data: { code: 'FORBIDDEN', httpStatus: 403 } } } });
  await mock(page, { ...newAccount, activity: refusal('Verification tier "full" required for bank in XX') });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'todo');
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'todo');
  await page.unrouteAll();
  await mock(page, { ...newAccount, activity: refusal('Not offered in your region') });
  await page.reload();
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'todo');
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'unknown');
});

test('Get started can be hidden, and stays hidden for this person', async ({ page }) => {
  await mock(page, newAccount);
  await open(page);
  await expect(page.getByTestId('home-started')).toBeVisible();
  await page.getByRole('button', { name: 'Hide Get started' }).click();
  await expect(page.getByTestId('home-started')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('intafaced.customer.home.started.v1:00000000-0000-4000-8000-000000000001'))).toBe(
    'dismissed',
  );
  await page.reload();
  await page.getByTestId('if-home').waitFor();
  await expectHero(page, '$0.00');
  await expect(page.getByTestId('home-started')).toHaveCount(0);
  await expect(page.locator(':is([data-testid="home-watch"], [data-testid="home-yours"])').first()).toBeVisible();
});

test('holding money ticks Add money, and Get started stays until every step is done', async ({ page }) => {
  let funded = false;
  await page.clock.install();
  await mock(page, {
    ...newAccount,
    balance: () => (funded ? balances() : emptyBalances()),
  });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'todo');
  funded = true;
  await page.clock.runFor(31_000);
  await expect(page.getByTestId('volt-stack')).toBeVisible();
  await expect(started.locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'done');
  await expect(started.locator('[data-step="trade"]')).toHaveAttribute('data-status', 'todo');
  await expect(started.getByTestId('home-started__count')).toHaveText('2 of 5 done');
});

test('an empty account that has already done every step is not asked again', async ({ page }) => {
  await mock(page, {
    balance: emptyBalances,
    kyc: () => kycAnswer('basic'),
    passkeys: () => passkeyList(1),
    alerts: () => alertList(),
    activity: () => activityPage([activityRow('trade', 'in', '1', 'BTC'), activityRow('deposit', 'in', '50')]),
  });
  await open(page);
  await expectHero(page, '$0.00');
  await expect(page.getByTestId('home-activity')).toBeVisible();
  await expect(page.getByTestId('home-started')).toHaveCount(0);
});

test('a person who hid Get started makes none of its reads', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('intafaced.customer.home.started.v1:00000000-0000-4000-8000-000000000001', 'dismissed'),
  );
  const api = await mock(page, { kyc: () => kycAnswer('none'), passkeys: () => passkeyList(0), alerts: () => alertList([]) });
  await open(page);
  await expect(page.getByTestId('volt-stack')).toBeVisible();
  await expect(page.getByTestId('home-started')).toHaveCount(0);
  expect(api.seen.filter((path) => ['kyc.status', 'webauthn.list', 'notify.alerts'].includes(path))).toEqual([]);
});

test('Get started shows final-size placeholders while the answers are on their way', async ({ page }) => {
  const api = await mock(page, { ...newAccount, kyc: null, passkeys: null, alerts: null, activity: null });
  await open(page);
  const started = page.getByTestId('home-started');
  await expect(started).toBeVisible();
  await expect(started.locator('.lt-ghost[data-busy] .lt-ghost-item').first()).toBeVisible();
  await expect(started.locator('a[data-status="done"]')).toHaveCount(1);
  await expect(started.locator('[data-step="register"]')).toHaveAttribute('data-status', 'done');
  await expect(page.getByTestId('home-activity')).toHaveAttribute('aria-hidden', 'true');
  const before = await started.boundingBox();
  await page.screenshot({ path: join(shots, 'home-new-account-loading.png') });
  await api.release(newAccount);
  await expect(started.getByTestId('home-started__count')).toHaveText('1 of 5 done');
  const after = await started.boundingBox();
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(2);
});

test('a failed activity list says so, with Try again, and does not touch the rest', async ({ page }) => {
  await mock(page, { ...newAccount, activity: 'error' });
  await open(page);
  await expect(page.getByTestId('home-main')).toContainText('Couldn’t load your activity.');
  await expect(page.getByTestId('home-started').locator('[data-step="trade"]')).toHaveAttribute('data-status', 'unknown');
  await expect(page.getByTestId('home-started').locator('[data-step="deposit"]')).toHaveAttribute('data-status', 'unknown');
  await expect(page.getByTestId('home-card').first()).toBeVisible();
  await page.screenshot({ path: join(shots, 'home-new-account-error.png') });
  await page.unrouteAll();
  await mock(page, newAccount);
  await page.getByTestId('home-main').getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('home-main')).toContainText('No activity');
});

test('Needs you lists each owner’s item, opening its room, in the owner’s order and within the cap', async ({ page }) => {
  const card = {
    id: 'card_frozen:c1',
    kind: 'card_frozen',
    source: 'bank',
    severity: 'warning',
    titleKey: 'bank.card.frozen',
    link: '/bank/cards',
    reasonCode: 'card.frozen_by_owner',
  };
  const payout = {
    id: 'payout_waiting:p1',
    kind: 'payout_waiting',
    source: 'pay',
    severity: 'info',
    titleKey: 'pay.payout.waiting',
    link: '/pay',
  };
  await mock(page, {
    homeConfig: () => ({
      workListCap: 2,
      workListOrder: ['payout_waiting', 'verification', 'card_frozen'],
      searchResultCap: null,
      revision: 3,
    }),
    'work:identity': () => ({ items: [verifyItem] }),
    'work:bank': () => ({ items: [card] }),
    'work:pay': () => ({ items: [payout] }),
  });
  await open(page);
  const work = page.locator('section[aria-labelledby="home-work-title"]');
  const rows = work.getByTestId('home-work__row');
  await expect(rows).toHaveCount(2);
  expect(await rows.evaluateAll((nodes) => nodes.map((node) => [node.dataset.kind, node.getAttribute('href')]))).toEqual([
    ['payout_waiting', '/pay'],
    ['verification', '/verification'],
  ]);
  await expect(rows.nth(1)).toContainText('Verify your identity');
  await expect(work).toContainText('1 more not shown.');
  await page.screenshot({ path: join(shots, 'home-work-list.png') });
});

test('Needs you never says "nothing" on a missing answer: a blank cap is refused with its code, an owner not answering is named', async ({
  page,
}) => {
  await mock(page, { homeConfig: () => ({ workListCap: null, workListOrder: null, searchResultCap: null, revision: 1 }) });
  await open(page);
  const work = page.locator('section[aria-labelledby="home-work-title"]');
  await expect(work).toContainText('List size not set');
  await expect(work).toContainText('home.work_list_cap_unset');
  await expect(work).not.toContainText('Nothing needs you');

  await page.unrouteAll();
  await mock(page, { 'work:bank': { status: 404, json: { error: { message: 'No procedure found on path "workItems.list"' } } } });
  await page.reload();
  await expect(work).toContainText('Nothing so far from the services that answered.');
  await expect(work).toContainText('Not served here: Bank.');
  await expect(work).not.toContainText('Nothing needs you');

  await page.unrouteAll();
  await mock(page, { 'work:pay': () => ({ items: [{ ...verifyItem }] }) });
  await page.reload();
  await expect(work).toContainText('Couldn’t check: Pay.');
});

test('unpriced assets are named, not counted, and never shown as zero', async ({ page }) => {
  await mock(page, { balance: () => balances({ XYZ: { free: '5', used: '0', total: '5' } }) });
  await open(page);
  await expect(page.getByTestId('home-unpriced-note')).toContainText('Excludes 1 coin (no USD price)');
  await expect(page.getByTestId('home-unpriced-note')).toContainText('Not counted: XYZ');
  await page.unrouteAll();
  await mock(page, { balance: () => balances({ XYZ: { free: '5', used: '0', total: '5' }, ABC: { free: '1', used: '0', total: '1' } }) });
  await page.reload();
  await expect(page.getByTestId('home-unpriced-note')).toContainText('Excludes 2 coins (no USD price)');
});

test('a window shorter than a day says "since HH:mm"', async ({ page }) => {
  const hour = 3_600_000;
  const start = Math.floor((Date.now() - 3 * hour) / hour) * hour;
  await mock(page, { tickers: () => tickers({ withOpen: false }), ohlcv: (symbol) => hourlyCandles(symbol, 3) });
  await open(page);
  const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(start);
  await expect(page.getByTestId('home-change')).toContainText(`since ${clock}`);
  await expect(page.getByTestId('home-change')).not.toContainText('Today');
});

test('the server windowStart decides the label: 4 hours is "since", never "Today" (critic H5)', async ({ page }) => {
  const start = Date.now() - 4 * 3_600_000;
  await mock(page, { tickers: () => tickers({ windowStart: start }) });
  await open(page);
  const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' }).format(start);
  await expect(page.getByTestId('home-change')).toContainText(`since ${clock}`);
  await expect(page.getByTestId('home-change')).not.toContainText('Today');
});

test('a zone the person picked is named, so "11:29" is never taken for local time (critic H6)', async ({ page }) => {
  const start = Date.now() - 4 * 3_600_000;
  await page.addInitScript(() =>
    localStorage.setItem('intafaced.customer.view.v1', JSON.stringify({ timeZone: 'UTC+8', timeZoneChosen: true, layoutMode: 'simple' })),
  );
  await mock(page, { tickers: () => tickers({ windowStart: start }) });
  await open(page);
  const clock = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Etc/GMT-8' }).format(
    start,
  );
  await expect(page.getByTestId('home-change')).toContainText(`since ${clock} UTC+8`);
});

test('no orderable markets: Markets, Top movers and Watchlist are omitted', async ({ page }) => {
  await mock(page, { markets: [] });
  await open(page);
  await expectHero(page, '$4,100.00');
  await expect(page.getByTestId('home-unpriced-note')).toContainText('Excludes 2 coins (no USD price)');
  await expect(page.getByTestId('home-change').locator('[data-slot="change-text"]')).toHaveCount(0);
  await expect(page.getByTestId('home-change').getByTestId('derived-total-note')).toContainText('Named spaces not included');
  expect(await texts(page.locator('[data-testid="home-actions"] > *'))).toEqual(['Send', 'Receive']);
  for (const selector of [
    '[data-testid="home-cards"]',
    '[data-testid="home-pills"]',
    ':is([data-testid="home-watch"], [data-testid="home-yours"])',
    '[data-testid="home-side"]',
  ])
    await expect(page.locator(selector)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Markets|Top movers|Popular|Watchlist/ })).toHaveCount(0);
  await page.screenshot({ path: join(shots, 'home-state-no-markets.png') });
});

test('refused balance: plain panel in place of the hero, markets still render', async ({ page }) => {
  await mock(page, {
    balance: { status: 403, json: { error: { message: 'denied', data: { intafacedCode: 'denied.screening_fixture' } } } },
  });
  await open(page);
  await expect(page.locator('[data-slot="state-block"]')).toContainText('Paused for account checks');
  await expect(page.locator('[data-slot="state-block"]')).toContainText('Your account is paused while checks are set up.');
  await expect(page.locator('[data-slot="state-block"]')).toContainText('Ref SCR-1');
  await expect(page.locator('[data-slot="state-block"]')).not.toContainText('denied.screening_fixture');
  expect(await texts(page.locator('[data-testid="home-actions"] > *'))).toEqual(['Receive']);
  await expect(page.locator('[data-slot="hero-number"]')).toHaveCount(0);
  await expect(page.getByTestId('home-card').first()).toBeVisible();
  await page.screenshot({ path: join(shots, 'home-state-refused.png') });
});

test('failed balance call offers "Try again", which works', async ({ page }) => {
  await mock(page, { balance: 'error' });
  await open(page);
  await expect(page.locator('[data-slot="state-block"]')).toContainText('Couldn’t load your balance.');
  await expect(page.getByTestId('home-card').first()).toBeVisible();
  await page.unrouteAll();
  await mock(page);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expectHero(page, '$12,481.29');
});

test('favourites from the existing device store become the Watchlist', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('trade-favorites:00000000-0000-4000-8000-000000000001', JSON.stringify(['ETH-USDT', 'SOL-USDT', 'NOPE-USDT'])),
  );
  await mock(page);
  await open(page);
  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Watchlist');
  expect(await texts(page.getByTestId('home-watch').getByTestId('home-watch__ticker'))).toEqual(['ETH', 'SOL']);
  await expect(page.locator('[data-testid="home-watch__head"] a, [data-testid="home-watch__head"] button')).toHaveCount(0);
});

test('a star on a card or row adds the market to the watchlist and takes it off again', async ({ page }) => {
  await mock(page);
  await open(page);
  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Popular');
  await page.getByRole('button', { name: 'Add ETH to watchlist' }).first().click();
  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Watchlist');
  expect(await texts(page.getByTestId('home-watch').getByTestId('home-watch__ticker'))).toEqual(['ETH']);
  await expect(page.getByRole('button', { name: 'Remove ETH from watchlist' }).first()).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('trade-favorites:00000000-0000-4000-8000-000000000001'))).toBe('["ETH-USDT"]');
  await page.getByRole('button', { name: 'Remove ETH from watchlist' }).first().click();
  await expect(page.getByTestId('home-watch').getByTestId('home-watch__head').locator('h2')).toHaveText('Popular');
});

test('with four markets or fewer, Top movers is left out because it would repeat the cards (critic M1)', async ({ page }) => {
  await mock(page, { markets: () => markets.filter((market) => ['BTC-USDT', 'ETH-USDT', 'IFC-USDT'].includes(market.symbol)) });
  await open(page);
  await expect(page.getByTestId('home-card').first()).toBeVisible();
  expect(await page.getByTestId('home-card').count()).toBe(3);
  await expect(page.getByTestId('home-pills')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Top movers' })).toHaveCount(0);
});

test("with the venue on, Home's markets are the venue's at the venue's prices, as the Markets list shows them", async ({ page }) => {
  const listing = { opensAt: '2026-11-24T09:00:00.000Z', delistsAt: null, routing: 'show', open: true, delisted: false };
  const venueMarket = (symbol, kind, baseAsset) => ({
    symbol,
    kind,
    baseAsset,
    quoteAsset: 'USDC',
    tickSize: '0.1',
    lotSize: '0.001',
    status: 'trading',
    session: { known: false },
    listing,
  });
  const asOf = { venueId: 'test-venue-sim', asOf: '2026-11-24T10:00:00.000Z' };
  await mock(page, {
    'venue/market-states': () => ({
      ...asOf,
      value: {
        venue: { id: 'v', displayName: 'TEST' },
        markets: [venueMarket('BTC-USDC', 'spot', 'BTC'), venueMarket('ETH-PERP', 'perpetual', 'ETH')],
        test: true,
      },
    }),
    'venue/tickers': () => ({
      ...asOf,
      test: true,
      value: {
        'BTC-USDC': {
          symbol: 'BTC-USDC',
          last: '97000.5',
          high: '98000',
          low: '96000',
          baseVolume: '12.5',
          quoteVolume: '1212500',
          bid: '97000',
          ask: '97001',
          spread: '1',
        },
      },
    }),
  });
  await open(page);
  await expect(page.getByTestId('home-card')).toHaveCount(1);
  await expect(page.getByTestId('home-card')).toContainText('BTC');
  await expect(page.getByTestId('home-card')).toContainText('$97,000.5');
  await expect(page.getByTestId('home-card')).not.toContainText('67,812');
  await expect(page.getByRole('heading', { name: 'Top movers' })).toHaveCount(0);
});
