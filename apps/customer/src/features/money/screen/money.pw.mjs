import { test, expect } from '@playwright/test';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activityPage1,
  activityPage2,
  balances,
  buyLines,
  cashOnlySummary,
  closedOrders,
  emptyBalances,
  emptySummary,
  fills,
  holdLines,
  olderServerLines,
  hourlyCandles,
  markets,
  openOrders,
  spaces,
  summary,
  tickers,
  trpc,
} from './money.fixtures.mjs';

const shots = process.env.MONEY_SHOTS ?? join(tmpdir(), 'intafaced-money-shots');
mkdirSync(shots, { recursive: true });
const referencePortfolio = process.env.MONEY_REFERENCE_PORTFOLIO;
const referenceActivity = process.env.MONEY_REFERENCE_ACTIVITY;

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|\broom\b|\bledger\b|\btier\b/i;
const moneyShape = /^[−+]?[$]?[\d,]+(\.\d+)?[%A-Z ]*$|^—$|^••••$/;

const missing = {
  status: 404,
  json: {
    error: { message: 'No "query"-procedure on path "portfolio.summary"', code: -32004, data: { code: 'NOT_FOUND', httpStatus: 404 } },
  },
};
const pricesDown = {
  status: 503,
  json: {
    error: {
      message: "Prices can't be loaded right now, so your total can't be shown. Try again in a minute. (bank.prices_unavailable)",
      code: -32603,
      data: { code: 'SERVICE_UNAVAILABLE', httpStatus: 503 },
    },
  },
};
const paused = {
  status: 403,
  json: {
    error: { message: 'paused', code: -32003, data: { code: 'FORBIDDEN', intafacedCode: 'denied.screening_fixture', httpStatus: 403 } },
  },
};

const exchange = {
  markets: () => markets,
  tickers: () => tickers(),
  balance: () => balances(),
  ohlcv: (symbol) => hourlyCandles(symbol),
  'account/trades': () => fills(),
  'orders/open': () => openOrders(),
  'orders/closed': () => closedOrders(),
  'venue/status': () => ({ enabled: false }),
};
const bankDefaults = {
  'portfolio.summary': () => summary(),
  'portfolio.holdingsChange': (input) => ({
    from: input.from,
    to: '2026-10-20T12:00:00.000Z',
    rows: [
      {
        assetId: 'BTC',
        startAmount: '0.05',
        endAmount: '0.1',
        change: '0.05',
        startPriceUsd: '65000',
        endPriceUsd: '67812.4',
        startValueUsd: '3250',
        endValueUsd: '6781.24',
      },
    ],
  }),
  'spaces.list': () => spaces(),
  'activity.list': (input) => (input?.cursor ? activityPage2() : activityPage1()),
  'business.list': () => [],
  'dormancy.notices': () => [],
  'deposits.pending': () => ({ items: [] }),
  'activity.notes': () => ({ notes: [] }),
  'activity.taxEffects': () => ({ label: 'TEST', effects: {} }),
};

async function mock(page, { bank = {}, rest = {} } = {}) {
  const servedBank = { ...bankDefaults, ...bank };
  const servedRest = { ...exchange, ...rest };
  const held = [];
  const seen = [];
  const answer = (route, value, arg) => {
    if (value === 'error') return route.fulfill({ status: 500, body: 'no' });
    if (value && typeof value === 'object' && 'status' in value && 'json' in value)
      return route.fulfill({ status: value.status, json: value.json });
    const body = typeof value === 'function' ? value(arg) : value;
    return route.fulfill({ status: 200, json: body });
  };
  await page.route('**/api/bank/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedure = decodeURIComponent(url.pathname.split('/trpc/')[1]);
    const posted = route.request().postData();
    const input = url.searchParams.get('input') ? JSON.parse(url.searchParams.get('input')) : posted ? JSON.parse(posted) : undefined;
    seen.push({ procedure, input });
    if (!(procedure in servedBank)) return route.fulfill({ status: 404, json: missing.json });
    const value = servedBank[procedure];
    if (value === null) return void held.push({ route, procedure, input });
    if (value && typeof value === 'object' && 'status' in value && 'json' in value) return answer(route, value);
    if (value === 'error') return answer(route, value);
    return route.fulfill({ status: 200, json: trpc(typeof value === 'function' ? value(input) : value) });
  });
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace(/^\/api\/v1\//, '');
    const name = path.startsWith('ohlcv/') ? 'ohlcv' : path === 'account/balance' ? 'balance' : path;
    const arg = name === 'ohlcv' ? decodeURIComponent(path.slice('ohlcv/'.length)) : undefined;
    seen.push({ procedure: `rest:${path}` });
    if (!(name in servedRest)) return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    return answer(route, servedRest[name], arg);
  });
  return {
    seen,
    calls: (procedure) => seen.filter((call) => call.procedure === procedure),
    release: async () => {
      for (const name of Object.keys(servedBank)) if (servedBank[name] === null) servedBank[name] = bankDefaults[name];
      for (const { route, procedure, input } of held.splice(0))
        await route.fulfill({ status: 200, json: trpc(bankDefaults[procedure](input)) });
    },
  };
}

const open = async (page, path = '/money') => {
  await page.goto(path);
  await page.getByTestId('if-money').waitFor();
};

const heroText = (page) =>
  page.locator('[data-slot="hero-number"]').evaluate((node) => {
    const figure = node.querySelector('[role="img"]')?.getAttribute('aria-label') ?? node.firstElementChild?.textContent ?? '';
    return figure.trim();
  });
const token = (page, name) =>
  page.evaluate((n) => parseFloat(getComputedStyle(document.querySelector('[data-system="app"]')).getPropertyValue(n)), name);
const appRow = async (page) =>
  parseFloat(
    await page
      .locator('[data-system="app"]')
      .first()
      .evaluate((node) => getComputedStyle(node).getPropertyValue('--app-row-1')),
  );
const appColour = (page, name) =>
  page
    .locator('[data-system="app"]')
    .first()
    .evaluate((scope, n) => {
      const probe = document.createElement('span');
      probe.style.color = `var(${n})`;
      scope.append(probe);
      const colour = getComputedStyle(probe).color;
      probe.remove();
      return colour;
    }, name);
const rowHeight = (page) => token(page, '--lit-row-h');
const expectHero = (page, text) => expect.poll(() => heroText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim().replace(/\s+/g, ' ')));
const seen = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.innerText.trim().replace(/\s+/g, ' ')));
const snap = async (page, name) => {
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, `${name}.png`) });
};
async function shootBoth(page, name, prepare) {
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(size);
    if (prepare) await prepare();
    await snap(page, `${name}-${size.width}x${size.height}`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test('portfolio from the bank at 1440x900: numbers, layout, words, keyboard path', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  const api = await mock(page, { bank: { 'portfolio.balanceBreakdown': () => ({ assets: [] }) } });
  await open(page);
  const root = page.getByTestId('if-money');
  await expect(page.getByTestId('money-label')).toContainText('Est. total value');
  await expectHero(page, '$12,481.91');
  await expect(root).toHaveAttribute('data-source', 'server');
  await expect(page.getByTestId('money-change')).toContainText('up $206.26 (1.68%)');
  await expect(page.getByTestId('money-change').locator('.lit-change')).toHaveAttribute('data-dir', 'up');
  await expect(page.getByTestId('money-change')).toContainText('Today');
  await expect(page.getByTestId('money-change')).not.toContainText('from price moves');

  await expect(page.getByTestId('money-head').locator(':is([data-testid="money-note"], [data-testid="derived-total-note"])')).toContainText(
    'Excludes 1 coin (no USD price)',
  );
  await expect(page.getByTestId('money-head').locator(':is([data-testid="money-note"], [data-testid="derived-total-note"])')).toContainText(
    'Not counted: ZED',
  );

  expect(await texts(page.getByTestId('money-actions').getByRole('link'))).toEqual(['Buy', 'Sell', 'Convert', 'Send', 'Receive']);
  await expect(page.getByTestId('money-actions').locator('a.app-act--lime')).toHaveText(['Buy']);
  await expect(page.getByTestId('money-actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/buy?side=buy');
  await expect(page.getByTestId('money-actions').locator('a').nth(1)).toHaveAttribute('href', '/trade/buy?side=sell');
  for (const height of await page
    .getByTestId('money-actions')
    .locator('a')
    .evaluateAll((nodes) => nodes.map((node) => Math.round(node.getBoundingClientRect().height))))
    expect(height).toBe(await token(page, '--app-key-h'));

  const bar = page.getByTestId('money-alloc').locator('.app-split__bar');
  expect(Math.round((await bar.boundingBox()).height)).toBe(await token(page, '--app-bar-split'));
  expect(await texts(page.getByTestId('money-alloc__legend').locator('li'))).toEqual([
    'BTC54.33%',
    'USDT32.85%',
    'ETH12.82%',
    'DOGE<0.01%',
  ]);
  await expect(bar.locator('i')).toHaveCount(4);
  expect(await bar.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0);
  await expect(page.getByTestId('money-alloc').locator('table')).toContainText('Share of your total');

  await expect(page.locator('#cash [data-testid="money-card__head"]')).toContainText('Cash');
  await expect(page.locator('#cash [data-testid="money-card__head"]')).toContainText('$4,100.00');
  await expect(page.locator('#crypto [data-testid="money-card__head"]')).toContainText('Crypto');
  await expect(page.locator('#crypto [data-testid="money-card__head"]')).toContainText('$8,381.91');
  expect(await texts(page.locator('#cash tbody tr [data-testid="money-coin__text"]'))).toEqual(['USDT· 32.85%Tether']);
  expect(await texts(page.locator('#crypto > [data-testid="money-table"] tbody tr [data-testid="money-coin__text"]'))).toEqual([
    'BTC· 54.33%Bitcoin',
    'ETH· 12.82%Ethereum',
    'ZED',
  ]);
  const btc = page.locator('#crypto tr[data-asset="BTC"]');
  expect(await seen(btc.locator('td').nth(1))).toEqual(['0.1 BTC']);
  expect(await texts(btc.locator('td').nth(2))).toEqual(['$67,812.40']);
  expect(await texts(btc.locator('td').nth(3))).toEqual(['$6,781.24']);
  expect(await texts(btc.locator('td').nth(4))).toEqual(['up $181.24 (2.75%)']);
  expect(
    await btc
      .locator('td')
      .nth(4)
      .locator('[data-arrow]')
      .evaluateAll((nodes) => nodes.map((n) => n.dataset.arrow)),
  ).toEqual(['up']);
  await expect(btc.locator('td').nth(4).locator('.lt-arrow-up')).toHaveCount(1);
  expect((await btc.locator('td').nth(4).locator('[data-arrow]').boundingBox()).width).toBeGreaterThan(0);
  expect(await page.getByTestId('if-money').locator('a[href^="/coin/"]').count()).toBe(0);
  const zed = page.locator('#crypto tr[data-asset="ZED"]');
  expect(await texts(zed.locator('td').nth(2))).toEqual(['—']);
  await expect(zed.locator('td').nth(2)).toHaveAttribute('title', 'No price published');
  expect(await texts(zed.locator('td').nth(3))).toEqual(['—']);
  expect(await texts(btc.locator('[data-testid="money-row__actions"] > *'))).toEqual(['Buy', 'Sell', 'Send']);
  await expect(btc.getByTestId('money-row__actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/buy?asset=BTC&side=buy');
  await expect(btc.getByTestId('money-row__actions').locator('a').nth(1)).toHaveAttribute('href', '/trade/buy?asset=BTC&side=sell');
  await expect(btc.getByTestId('money-row__actions').locator('a').nth(2)).toHaveAttribute('href', '/pay/send?asset=BTC');
  expect(await texts(zed.locator('[data-testid="money-row__actions"] > *'))).toEqual(['Send']);
  expect(await texts(page.locator('#cash tr[data-asset="USDT"] [data-testid="money-row__actions"] > *'))).toEqual(['Convert', 'Send']);
  await expect(page.locator('#cash tr[data-asset="USDT"] [data-testid="money-row__actions"] a').nth(0)).toHaveAttribute(
    'href',
    '/trade/convert?from=USDT',
  );
  await expect(btc.locator('td').nth(1).locator('a')).toHaveAttribute('href', '/money/balance/BTC');
  await expect(btc.locator('td').nth(1).locator('a')).toHaveAttribute('title', 'See the entries behind BTC');
  await expect(btc.locator('td').nth(1).locator('a')).toHaveAttribute('aria-label', '0.1 BTC. See the entries behind BTC');
  expect(Math.round((await btc.boundingBox()).height)).toBe(await rowHeight(page));

  const small = page.getByTestId('money-small').locator('summary');
  await expect(small).toContainText('Small balances');
  await expect(small).toContainText('1 coin under $1');
  await expect(page.locator('tr[data-asset="DOGE"]')).toBeHidden();
  await small.click();
  await expect(page.locator('tr[data-asset="DOGE"]')).toBeVisible();
  expect(await texts(page.locator('tr[data-asset="DOGE"] td').nth(3))).toEqual(['$0.6173']);
  await small.click();
  await expect(page.locator('tr[data-asset="DOGE"]')).toBeHidden();

  await expect(page.locator('#accounts h2')).toHaveText('Your spaces');
  expect(await texts(page.getByTestId('money-accounts__row'))).toEqual(['Rent300 USDT', 'Long term0.04 BTC']);

  const tops = await page.evaluate(() =>
    ['[data-slot="hero-number"]', '[data-testid="money-alloc"]', '#cash', '#crypto', '#accounts'].map(
      (selector) => document.querySelector(selector).getBoundingClientRect().top,
    ),
  );
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);
  expect(Math.round((await root.boundingBox()).width)).toBe(Math.round(await page.locator('#main').evaluate((node) => node.clientWidth)));
  expect(
    await page
      .locator('[data-slot="hero-number"] [data-slot="money"]')
      .evaluate((node) => getComputedStyle(node).fontSize + '/' + getComputedStyle(node).lineHeight),
  ).toBe('34px/36.72px');

  expect(await root.innerText()).not.toMatch(forbidden);
  for (const value of await texts(page.locator('[data-slot="money"]:not([data-size])')))
    expect(value, `money shape: ${value}`).toMatch(moneyShape);

  await expect(page.getByTestId('money-label')).toContainText('USDT and USDC count as 1 USD');
  await page.getByTestId('money-label').getByTestId('if-tip').hover();
  const openTip = page.getByTestId('money-label').locator('.lit-tip[data-open] .lit-tip__bubble');
  await expect(openTip).toBeVisible();
  expect((await openTip.boundingBox()).y).toBeGreaterThanOrEqual(56);
  await page.mouse.move(0, 0);

  await page.getByTestId('harness-bar').locator('a').last().focus();
  const ring = await appColour(page, '--app-focus');
  const path = [];
  for (let step = 0; step < 40; step++) {
    await page.keyboard.press('Tab');
    const stop = await page.evaluate(() => {
      const node = document.activeElement;
      const style = getComputedStyle(node);
      return {
        name: node.getAttribute('aria-label') ?? node.textContent.trim().replace(/\s+/g, ' ').slice(0, 24),
        href: node.getAttribute('href'),
        outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
        inside: Boolean(node.closest('[data-testid="if-money"]')),
      };
    });
    if (!stop.inside) break;
    expect(stop.outline, `focus ring on ${stop.name}`).toBe(`solid 2px ${ring}`);
    path.push(stop);
  }
  expect(path.slice(0, 3).map((stop) => stop.name)).toEqual(['Hide balances', 'How the total is worked out', 'About this change']);
  expect(
    path
      .filter((stop) => stop.href)
      .map((stop) => stop.href)
      .slice(0, 8),
  ).toEqual([
    '/trade/buy?side=buy',
    '/trade/buy?side=sell',
    '/trade/convert',
    '/pay/send',
    '/pay/receive',
    '/money/balance/USDT',
    '/trade/convert?from=USDT',
    '/pay/send?asset=USDT',
  ]);

  await snap(page, 'portfolio-loaded-1440x900');
  expect(errors).toEqual([]);
  expect(api.calls('portfolio.summary').length).toBeGreaterThan(0);
  await expect(root).toHaveAttribute('data-source', 'server');
});

test('portfolio screenshots: loaded, row actions shown, side by side with the OKX portfolio', async ({ page }) => {
  await mock(page);
  await open(page);
  await expectHero(page, '$12,481.91');
  await page.locator('#crypto tr[data-asset="BTC"]').hover();
  await shootBoth(page, 'portfolio-loaded');
  await page.locator('#crypto tr[data-asset="BTC"]').hover();
  await page.screenshot({ path: join(shots, 'portfolio-loaded-row-hover-1440x900.png') });
  await page.getByTestId('money-small').locator('summary').click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, 'portfolio-small-balances-open-1440x900.png'), fullPage: true });
  await page.getByTestId('money-small').locator('summary').click();
  await page.mouse.move(0, 0);
  await page.screenshot({ path: join(shots, 'portfolio-loaded-full-1440.png'), fullPage: true });
  if (referencePortfolio && existsSync(referencePortfolio)) {
    const ours = readFileSync(join(shots, 'portfolio-loaded-1440x900.png')).toString('base64');
    const theirs = readFileSync(referencePortfolio).toString('base64');
    const compare = await page.context().newPage();
    await compare.setViewportSize({ width: 1440 + 1000, height: 940 });
    await compare.setContent(`<body style="margin:0;background:rgb(0 0 0);color:rgb(144 144 144);font:12px sans-serif;display:flex;gap:16px;padding:16px">
      <figure style="margin:0"><img src="data:image/png;base64,${ours}" style="width:1440px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">INTAFACED /money (local test, mocked data)</figcaption></figure>
      <figure style="margin:0"><img src="data:image/png;base64,${theirs}" style="height:900px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">Reference: OKX portfolio capture</figcaption></figure></body>`);
    await compare.screenshot({ path: join(shots, 'portfolio-side-by-side-okx.png') });
    await compare.close();
  }
});

test('an older bank without the summary: falls back to the data layer and shows the same kind of figures', async ({ page }) => {
  const api = await mock(page, { bank: { 'portfolio.summary': missing } });
  await open(page);
  await expectHero(page, '$12,481.29');
  await expect(page.getByTestId('if-money')).toHaveAttribute('data-source', 'derived');
  await expect(page.getByTestId('money-change')).toContainText('up $206.29');
  await expect(page.getByTestId('money-change').locator('.lit-change')).toHaveAttribute('data-dir', 'up');
  await expect(page.getByTestId('money-change')).toContainText('Today, from price moves');
  expect(await texts(page.locator('#crypto > [data-testid="money-table"] tbody tr [data-testid="money-coin__text"]'))).toEqual([
    'BTC· 54.33%Bitcoin',
    'ETH· 12.82%Ethereum',
  ]);
  expect(api.calls('rest:account/balance').length).toBeGreaterThan(0);
  await snap(page, 'portfolio-fallback-1440x900');
});

test('the portfolio links to the profit and loss room', async ({ page }) => {
  await mock(page, {});
  await open(page);
  const link = page.locator('a[data-testid="money-pnl-link"]');
  await expect(link).toContainText('Profit and loss');
  await expect(link).toHaveAttribute('href', '/money/pnl');
});

test('a dropped bank connection also falls back', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': 'error' } });
  await open(page);
  await expectHero(page, '$12,481.29');
  await expect(page.getByTestId('if-money')).toHaveAttribute('data-source', 'derived');
});

test('prices down: the bank refusal reads in plain words, with no fallback guess', async ({ page }) => {
  const api = await mock(page, { bank: { 'portfolio.summary': pricesDown } });
  await open(page);
  const block = page.locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(block).toContainText("Prices can't be loaded");
  await expect(block).toContainText('Try again in a minute');
  await expect(block).toContainText('Ref PRC-1');
  const text = await page.getByTestId('if-money').innerText();
  expect(text).not.toMatch(forbidden);
  expect(text).not.toContain('bank.prices_unavailable');
  expect(await texts(page.getByTestId('money-actions').getByRole('link'))).toEqual(['Receive']);
  expect(api.calls('rest:account/balance')).toHaveLength(0);
  await shootBoth(page, 'portfolio-refused');
});

test('account paused: the refusal has words and a reference, never the raw code', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': paused } });
  await open(page);
  const block = page.locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(block).toContainText('Paused for account checks');
  await expect(block).toContainText('Ref SCR-1');
  expect(await page.getByTestId('if-money').innerText()).not.toMatch(forbidden);
});

const notVerified = {
  status: 403,
  json: {
    error: { message: 'kyc required', code: -32003, data: { code: 'FORBIDDEN', intafacedCode: 'denied.kyc_required', httpStatus: 403 } },
  },
};

test('not verified yet: the balance card says to verify with its reference, and is never blank (#10596)', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': notVerified, 'activity.list': notVerified, 'dormancy.notices': notVerified } });
  await open(page);
  const block = page.getByTestId('money-head').locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(block).toContainText('Verify your identity first');
  await expect(block).toContainText('You need a verified account to do this.');
  await expect(block.getByText('Verify now')).toBeVisible();
  await expect(page.locator('[data-slot="state-block"]')).toHaveCount(1);
  const money = await page.getByTestId('if-money').innerText();
  await expect(block).toContainText('Ref VER-1');
  expect(money).not.toMatch(/kyc|denied/i);
  await shootBoth(page, 'portfolio-not-verified');
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'portfolio-not-verified-390x844');
  await page.setViewportSize({ width: 1440, height: 900 });

  await open(page, ALL);
  const refused = page.locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(refused).toContainText('Verify your identity first');
  await expect(page.getByTestId('dormancy-notice')).toHaveCount(0);
  const activity = await page.getByTestId('if-money').innerText();
  expect(activity).not.toMatch(/could not be read|kyc|denied/i);
  await shootBoth(page, 'activity-not-verified');
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'activity-not-verified-390x844');
});

test('loading shows final-size skeletons and nothing moves when data arrives', async ({ page }) => {
  const api = await mock(page, { bank: { 'portfolio.summary': null, 'spaces.list': null } });
  await open(page);
  const room = page.getByTestId('if-money');
  await expect(room).toHaveAttribute('aria-busy', 'true');
  const balance = room.getByRole('region', { name: 'Balance', exact: true });
  const heroGhost = balance.locator('.app-hero.app-skel__bar');
  await expect(heroGhost).toBeVisible();
  const hero = await heroGhost.boundingBox();
  expect(Math.round(hero.height)).toBe(Math.round((await token(page, '--app-t-hero')) * 1.08));
  const actions = page.getByTestId('money-actions');
  await expect(actions).toHaveAttribute('inert', '');
  const keyBoxes = () =>
    actions.locator('.app-actionbar > *').evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      }),
    );
  const keys = await keyBoxes();
  expect(keys).toHaveLength(5);
  for (const [, , width, height] of keys) {
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBe(await token(page, '--app-key-h'));
  }
  await expect(page.locator('[data-slot="hero-number"]')).toHaveCount(0);
  const before = await balance.boundingBox();
  await shootBoth(page, 'portfolio-loading');
  await api.release();
  await expectHero(page, '$12,481.91');
  await expect(room).not.toHaveAttribute('aria-busy', 'true');
  await expect(actions).not.toHaveAttribute('inert', '');
  await expect(actions.getByRole('link')).toHaveCount(5);
  expect(await keyBoxes()).toEqual(keys);
  const amount = await balance.locator('[data-slot="hero-figure"]').boundingBox();
  expect(Math.round(amount.y)).toBe(Math.round(hero.y));
  expect(Math.round(amount.height)).toBe(Math.round(hero.height));
  const after = await balance.boundingBox();
  expect(Math.round(after.y)).toBe(Math.round(before.y));
  expect(Math.round(after.height)).toBe(Math.round(before.height));
  expect(Math.round(after.x)).toBe(Math.round(before.x));
  expect(Math.round(after.width)).toBe(Math.round(before.width));
});

test('an account with nothing in it: zero is right here, and there is a way forward', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': emptySummary, 'spaces.list': [] }, rest: { balance: emptyBalances } });
  await open(page);
  await expectHero(page, '$0.00');
  const block = page.locator('[data-slot="state-block"][data-kind="empty"]');
  await expect(block).toContainText('You don’t hold anything yet.');
  await expect(block.locator('a')).toHaveText('Buy crypto');
  await expect(block.locator('a')).toHaveAttribute('href', '/trade/buy?side=buy');
  expect(await texts(page.getByTestId('money-actions').getByRole('link'))).toEqual(['Receive']);
  await expect(page.locator('#cash')).toHaveCount(0);
  await shootBoth(page, 'portfolio-empty');
});

test('nothing at all works: an error inside the page, with a way to try again', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': 'error' }, rest: { balance: 'error' } });
  await open(page);
  const block = page.locator('[data-slot="state-block"][data-kind="error"]');
  await expect(block).toContainText('Couldn’t load your balance.');
  await expect(block.getByRole('button', { name: 'Try again' })).toBeVisible();
  await shootBoth(page, 'portfolio-error');
});

test('cash only: no empty Crypto card and no meaningless "$0.00 today" line', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': cashOnlySummary, 'spaces.list': [] } });
  await open(page);
  await expectHero(page, '$250.00');
  await expect(page.locator('#crypto')).toHaveCount(0);
  await expect(page.getByTestId('money-change')).toHaveCount(0);
  await expect(page.locator('#accounts')).toHaveCount(0);
  await shootBoth(page, 'portfolio-cash-only');
});

test('a young market says "since HH:MM" instead of Today', async ({ page }) => {
  const windowStart = Date.UTC(2026, 9, 14, 8, 30);
  await mock(page, { bank: { 'portfolio.summary': () => summary({ windowStart }) } });
  await open(page);
  await expect(page.getByTestId('money-change')).toContainText('since 08:30');
});

test('the bank cannot list accounts: the page carries on without that section', async ({ page }) => {
  await mock(page, { bank: { 'spaces.list': 'error' } });
  await open(page);
  await expectHero(page, '$12,481.91');
  await expect(page.locator('#accounts')).toHaveCount(0);
});

test('Your spaces lists a named account only while it holds something; the picker still offers every one', async ({ page }) => {
  const empty = { ...spaces()[0], kind: 'named', id: 'sp-empty-test', name: 'Empty TEST', balance: '0' };
  await mock(page, { bank: { 'spaces.list': () => [...spaces(), empty] } });
  await open(page);
  const rows = await texts(page.getByTestId('money-accounts__row'));
  expect(rows).toEqual(['Rent300 USDT', 'Long term0.04 BTC']);
  await expect(page.getByTestId('money-accounts__row').filter({ hasText: 'Empty TEST' })).toHaveCount(0);
  await expect(page.getByLabel('Accounts shown').locator('option', { hasText: 'Empty TEST' })).toHaveCount(1);
});

test('a spaces answer with a balance that is not a decimal is not read: no account is shown from it', async ({ page }) => {
  const unread = { ...spaces()[0], kind: 'named', id: 'sp-unread-test', name: 'Unread TEST', balance: 'not-a-number' };
  await mock(page, { bank: { 'spaces.list': () => [...spaces(), unread] } });
  await open(page);
  await expectHero(page, '$12,481.91');
  await expect(page.locator('#accounts')).toHaveCount(0);
  await expect(page.getByText('Unread TEST')).toHaveCount(0);
});

test('hidden balances show bullets, prices and shares stay, and the choice is remembered', async ({ page }) => {
  await mock(page);
  await open(page);
  await page.getByRole('button', { name: 'Hide balances' }).click();
  await expect(page.getByRole('button', { name: 'Show balances' })).toBeVisible();
  await expectHero(page, 'Hidden');
  await expect(page.locator('[data-slot="hero-number"]')).toHaveAttribute('data-hidden', 'true');
  await expect(page.locator('[data-slot="hero-number"]')).toContainText('••••••');
  await expect(page.locator('[data-slot="hero-number"]')).not.toContainText('12,481');
  await expect(page.getByTestId('money-change').locator('[data-slot="change-text"]')).toContainText('••••');
  await expect(page.getByTestId('money-change')).not.toContainText('206');
  expect(await texts(page.locator('#cash [data-slot="money"], #cash [data-slot="amount"]'))).toEqual(Array(7).fill('••••'));
  for (const value of await texts(page.locator('[data-slot="money"], [data-slot="amount"]'))) expect(value).toMatch(moneyShape);
  await expect(page.getByTestId('money-alloc__legend')).toContainText('54.33%');
  await snap(page, 'portfolio-hidden-1440x900');
  await page.reload();
  await expectHero(page, 'Hidden');
  await page.getByRole('button', { name: 'Show balances' }).click();
  await expectHero(page, '$12,481.91');
});

test('/money#crypto scrolls to the Crypto card', async ({ page }) => {
  await mock(page);
  await page.setViewportSize({ width: 1440, height: 500 });
  await open(page, '/money#crypto');
  await expectHero(page, '$12,481.91');
  await expect.poll(async () => Math.round((await page.locator('#crypto').boundingBox()).y)).toBeLessThan(140);
});

test('portfolio responsive: no horizontal page scroll at 1280, 1180, 768 and 390', async ({ page }) => {
  await mock(page);
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1180, height: 800 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page);
    await expectHero(page, '$12,481.91');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="if-money"] *')]
        .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
        .slice(0, 4)
        .map((node) => node.className || node.tagName),
    );
    expect(overflow, `${size.width}px, too wide: ${wide.join(' | ')}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(shots, `portfolio-${size.width}x${size.height}.png`), fullPage: size.width < 800 });
  }
});

// Catches: collateral with a ninth decimal in the remaining balance exposing excess precision in the Money table.
test('Money keeps the available amount separate from order holds and collateral at portfolio precision', async ({ page }) => {
  const available = '836.965650565';
  const total = '908.781568565';
  const summary = cashOnlySummary();
  await mock(page, {
    bank: {
      'portfolio.summary': () => ({
        ...summary,
        totalUsd: '908.78',
        cashUsd: '908.78',
        priced: summary.priced.map((row) => ({ ...row, amount: total, valueUsd: total })),
      }),
      'spaces.list': [],
      'portfolio.balanceBreakdown': () => ({
        assets: [
          {
            assetId: 'USDT',
            total,
            available,
            locked: [
              { kind: 'hold', amount: '58.72', claims: [{ purpose: 'order:o-1', amount: '58.72' }] },
              { kind: 'collateral', amount: '13.095918', claims: [{ purpose: 'position:p-1', amount: '13.095918' }] },
            ],
          },
        ],
      }),
    },
    rest: { balance: () => balances({ USDT: { free: available, used: '71.815918', total } }) },
  });
  await open(page);
  await expect(page.getByTestId('if-money')).toHaveAttribute('data-source', 'server');
  const row = page.locator('#cash tr[data-asset="USDT"]');
  await expect(row.locator('[data-col="available"]')).toHaveText('836.96565056');
  await expect(row.locator('[data-col="in-orders"]')).toHaveText('58.72');
  await expect(row.locator('[data-col="locked"]')).toHaveText('13.095918');
  await expect(row.locator('[data-col="in-spaces"]')).toHaveText('0');
});

test('Money: stake and collateral are in Locked, not in In orders, when the bank splits the locks', async ({ page }) => {
  const api = await mock(page, {
    bank: {
      'spaces.list': () => spaces().map((space) => ({ ...space, balance: '0' })),
      'portfolio.balanceBreakdown': () => ({
        assets: [
          {
            assetId: 'USDT',
            total: '4100',
            available: '4095',
            locked: [
              { kind: 'hold', amount: '3', claims: [{ purpose: 'order:o-1', amount: '3' }] },
              { kind: 'stake', amount: '2', claims: [{ purpose: 'token:stake:s-1', amount: '2' }] },
            ],
          },
        ],
      }),
    },
    rest: {
      balance: () => balances({ USDT: { free: '4095', used: '5', total: '4100.00' }, BTC: { free: '0.1', used: '0', total: '0.1' } }),
    },
  });
  await open(page);
  const usdt = page.locator('#cash tr[data-asset="USDT"]');
  expect(await texts(usdt.locator('td[data-col="available"]'))).toEqual(['4,095']);
  expect(await texts(usdt.locator('td[data-col="in-orders"]'))).toEqual(['3']);
  expect(await texts(usdt.locator('td[data-col="locked"]'))).toEqual(['2']);
  await expect(usdt.locator('td[data-col="locked"]')).toHaveAttribute('title', /Staked: 2/);
  const btc = page.locator('#crypto tr[data-asset="BTC"]');
  expect(await texts(btc.locator('td[data-col="locked"]'))).toEqual(['0']);
  expect(api.calls('portfolio.balanceBreakdown')[0].input).toEqual({ scope: 'main' });
});

test('Money: Available and In orders columns, the kit rows and the kit hero (critic H4)', async ({ page }) => {
  await mock(page, {
    bank: { 'spaces.list': () => spaces().map((space) => ({ ...space, balance: '0' })) },
    rest: {
      balance: () => balances({ USDT: { free: '4095', used: '5', total: '4100.00' }, BTC: { free: '0.1', used: '0', total: '0.1' } }),
    },
  });
  await open(page);
  await expectHero(page, '$12,481.91');
  expect(
    await page
      .locator('[data-slot="hero-number"] [data-slot="money"]')
      .evaluate((node) => getComputedStyle(node).fontSize + '/' + getComputedStyle(node).lineHeight),
  ).toBe('34px/36.72px');
  expect(await seen(page.locator('#crypto > [data-testid="money-table"] thead th'))).toEqual([
    'Coin',
    'Amount',
    'Price',
    'Value',
    'Today',
    'Available',
    'In orders',
    'Locked',
    'In spaces',
    'Actions',
  ]);
  const usdt = page.locator('#cash tr[data-asset="USDT"]');
  expect(await texts(usdt.locator('td[data-col="available"]'))).toEqual(['4,095']);
  expect(await texts(usdt.locator('td[data-col="in-orders"]'))).toEqual(['5']);
  expect(await texts(usdt.locator('td[data-col="in-spaces"]'))).toEqual(['0']);
  const btc = page.locator('#crypto tr[data-asset="BTC"]');
  expect(await texts(btc.locator('td[data-col="available"]'))).toEqual(['0.1']);
  expect(await texts(btc.locator('td[data-col="in-orders"]'))).toEqual(['0']);
  expect(await texts(btc.locator('td[data-col="in-spaces"]'))).toEqual(['0']);
  expect(Math.round((await btc.boundingBox()).height)).toBe(await rowHeight(page));
  await expect(page.getByTestId('money-actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/buy?side=buy');
  await expect(btc.getByTestId('money-row__actions').locator('a').nth(0)).toHaveAttribute('href', '/trade/buy?asset=BTC&side=buy');
  await expect(btc.getByTestId('money-row__actions').locator('a').nth(1)).toHaveAttribute('href', '/trade/buy?asset=BTC&side=sell');
  await expect(btc.getByTestId('money-row__actions')).toHaveCSS('opacity', '1');
  expect(await page.getByTestId('if-money').innerText()).not.toMatch(forbidden);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 1100, height: 800 },
  ]) {
    await page.setViewportSize(size);
    for (const row of [usdt, btc]) {
      const spacesBox = await row.locator('td[data-col="in-spaces"]').boundingBox();
      expect(spacesBox, `${size.width}px`).not.toBeNull();
      const actions = row.getByTestId('money-row__actions').locator('a');
      const firstAction = await actions.first().boundingBox();
      expect(firstAction, `${size.width}px`).not.toBeNull();
      expect(firstAction.x, `${size.width}px`).toBeGreaterThanOrEqual(spacesBox.x + spacesBox.width - 0.5);
    }
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByTestId('money-actions').locator('a').first()).toBeVisible();
  const lastCard = await page.getByTestId('money-pnl-link').evaluate((node) => {
    const { y, height } = node.previousElementSibling.getBoundingClientRect();
    return { y, height };
  });
  const pnl = await page.getByTestId('money-pnl-link').boundingBox();
  expect(lastCard).not.toBeNull();
  expect(pnl).not.toBeNull();
  expect(pnl.y - (lastCard.y + lastCard.height)).toBeGreaterThanOrEqual(await token(page, '--lit-gap-item'));
  await snap(page, 'portfolio-columns-1440x900');
  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `${size.width}px`).toBeLessThanOrEqual(0);
  }
});

test('Money: Available + In orders + In spaces add up to Amount (USDT 3,795 + 5 + 300 = 4,100)', async ({ page }) => {
  await mock(page, {
    rest: {
      balance: () =>
        balances({
          USDT: { free: '3795', used: '5', total: '3800.00' },
          BTC: { free: '0.06', used: '0', total: '0.06' },
          ETH: { free: '0.5', used: '0', total: '0.5' },
          DOGE: { free: '5', used: '0', total: '5' },
          ZED: { free: '12', used: '0', total: '12' },
        }),
    },
  });
  await open(page);
  const usdt = page.locator('#cash tr[data-asset="USDT"]');
  expect(await texts(usdt.locator('td[data-col="available"]'))).toEqual(['3,795']);
  expect(await texts(usdt.locator('td[data-col="in-orders"]'))).toEqual(['5']);
  expect(await texts(usdt.locator('td[data-col="in-spaces"]'))).toEqual(['300']);
  const btc = page.locator('#crypto tr[data-asset="BTC"]');
  expect(await texts(btc.locator('td[data-col="in-spaces"]'))).toEqual(['0.04']);
  await expect(page.getByTestId('held-note')).toHaveCount(0);
});

test('Money with the bank summary missing: In spaces is a dash, never 0, and the note points to Your spaces', async ({ page }) => {
  await mock(page, {
    bank: { 'portfolio.summary': missing },
    rest: {
      balance: () => balances({ USDT: { free: '4095', used: '5', total: '4100.00' }, BTC: { free: '0.1', used: '0', total: '0.1' } }),
    },
  });
  await open(page);
  await expect(page.getByTestId('if-money')).toHaveAttribute('data-source', 'derived');
  const usdt = page.locator('#cash tr[data-asset="USDT"]');
  expect(await texts(usdt.locator('td[data-col="in-spaces"]'))).toEqual(['—']);
  await expect(page.getByTestId('held-note')).toHaveCount(1);
  await expect(page.getByTestId('held-note')).toContainText('It is listed under Your spaces below.');
});

test('Money lists the named accounts only when one of them holds something (critic M9)', async ({ page }) => {
  await mock(page, { bank: { 'spaces.list': () => spaces().map((space) => ({ ...space, balance: '0' })) } });
  await open(page);
  await expectHero(page, '$12,481.91');
  await expect(page.locator('#accounts')).toHaveCount(0);
});

const ALL = '/money/activity?tab=all';
const chosen = (page) => page.getByTestId('money-tabs').locator('button[aria-pressed="true"]');
const chip = (page, name) => page.getByTestId('money-tabs').getByRole('button', { name, exact: true });
const amounts = (page) => texts(page.getByTestId('money-act__amount'));

test('activity opens on All, each kind one chip along with how many it holds', async ({ page }) => {
  await mock(page);
  await open(page, '/money/activity');
  await expect(page.locator('h1')).toHaveText('Activity');
  await expect(page.getByTestId('money-act')).toHaveCount(10);
  expect(await texts(page.getByTestId('money-tabs').locator('button'))).toEqual([
    'All10',
    'Trades1',
    'Orders0',
    'Deposits3',
    'Transfers5',
    'Fees1',
  ]);
  await expect(page.getByTestId('money-count')).toHaveText('10 read so far');
  await expect(chosen(page)).toHaveAccessibleName('All');
  await open(page, '/money/activity?tab=nonsense');
  await expect(chosen(page)).toHaveAccessibleName('All');
});

test('activity, every trade fill by fill, is built from fills: one row per trade with price, total and fee (critic H2)', async ({
  page,
}) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  const api = await mock(page);
  await open(page, '/money/activity?view=trades');
  await expect(page.locator('h1')).toHaveText('Trade history');
  expect(await texts(page.getByTestId('money-trade-tab').locator('thead th'))).toEqual(['Time', 'Trade', 'Price', 'Total', 'Fee']);
  const rows = page.getByTestId('money-trade-tab').locator('tbody tr');
  await expect(rows).toHaveCount(2);
  expect(await texts(rows.nth(0).locator('td'))).toEqual([
    '14 Oct, 08:02',
    'Bought 0.00015 BTCBTC/USDT',
    '65,083.66',
    '9.762549 USDT',
    '0.00000015 BTC',
  ]);
  expect(await texts(rows.nth(1).locator('td'))).toEqual([
    '13 Oct, 10:30',
    'Sold 0.002 BTCBTC/USDT',
    '64,000.00',
    '128.000000 USDT',
    '0.128 USDT',
  ]);
  expect(Math.round((await rows.first().boundingBox()).height)).toBe(await appRow(page));
  expect(await page.getByTestId('if-money').innerText()).not.toMatch(forbidden);
  expect(api.calls('activity.list')).toHaveLength(0);
  expect(api.seen.filter((call) => call.procedure === 'rest:account/trades').length).toBeGreaterThan(0);
  await snap(page, 'activity-trades-1440x900');
  expect(errors).toEqual([]);
});

test('activity ?asset= narrows every chip and the trades to one coin, shows a removable chip, and unknown coins read as empty', async ({
  page,
}) => {
  test.slow();
  await mock(page);
  const remove = (name) => page.getByRole('button', { name: `Remove the ${name} filter` });
  const fillRows = page.getByTestId('money-trade-tab').locator('tbody tr');
  await open(page, '/money/activity?view=trades&asset=BTC');
  await expect(fillRows).toHaveCount(2);
  await expect(remove('BTC')).toHaveText('BTC');
  await open(page, '/money/activity?view=trades&asset=USDT');
  await expect(fillRows).toHaveCount(2);
  await open(page, '/money/activity?view=trades&asset=ETH');
  await expect(remove('ETH')).toBeVisible();
  await expect(fillRows).toHaveCount(0);
  await expect(page.getByTestId('money-state')).toContainText('No ETH trades yet');
  await open(page, '/money/activity?view=trades&asset=ZZZ');
  await expect(page.getByTestId('money-state')).toContainText('No ZZZ trades yet');
  await remove('ZZZ').click();
  await expect(page).toHaveURL(/\/money\/activity\?view=trades$/);
  await expect(remove('ZZZ')).toHaveCount(0);
  await expect(fillRows).toHaveCount(2);
  await open(page, '/money/activity?tab=all&asset=BTC');
  await expect(remove('BTC')).toHaveText('BTC');
  await expect(page.getByTestId('money-act')).toHaveCount(1);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual(['Bought BTC']);
  expect(await amounts(page)).toEqual(['−678.124']);
  const entry = page.getByTestId('money-entry');
  await expect(entry).toContainText('Paid678.124 USDT');
  await expect(entry).toContainText('Received0.01 BTC');
  await expect(entry).toContainText('Fee0.6781 USDT');
  await open(page, '/money/activity?tab=all&asset=ETH');
  await expect(page.getByTestId('money-act')).toHaveCount(2);
  await open(page, '/money/activity?tab=all&asset=ZZZ');
  await expect(page.getByTestId('money-state')).toContainText('Nothing matches these filters.');
  await expect(page.getByTestId('money-act')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await open(page, '/money/activity?tab=all&asset=BTC');
  await chip(page, 'Deposits').click();
  await expect(page).toHaveURL(/tab=deposits&asset=BTC$/);
  await snap(page, 'activity-asset-chip-1440x900');
  await remove('BTC').click();
  await expect(page).toHaveURL(/\/money\/activity\?tab=deposits$/);
  await expect(remove('BTC')).toHaveCount(0);
});

test('activity, your orders, shows open orders with Cancel and the order history (critic H2)', async ({ page }) => {
  await mock(page);
  await open(page, '/money/activity?view=orders');
  await expect(page.locator('h1')).toHaveText('Your orders');
  expect(await texts(page.getByTestId('money-trade-tab__head'))).toEqual(['Open orders', 'Order history']);
  const tables = page.getByTestId('money-trade-tab').locator('table');
  await expect(tables).toHaveCount(2);
  const open_ = tables.nth(0).locator('tbody tr');
  await expect(open_).toHaveCount(1);
  await expect(open_.getByRole('button', { name: /Cancel buy order for 0.00008 BTC/ })).toBeVisible();
  const history = tables.nth(1).locator('tbody tr');
  await expect(history).toHaveCount(2);
  expect(await texts(history.locator('td:last-child'))).toEqual(['Filled', 'Cancelled']);
  await snap(page, 'activity-orders-1440x900');
});

test('every link that means "my orders" lands on the Orders chip, and the orders themselves are one tap inside', async ({ page }) => {
  await mock(page);
  await open(page, '/money/activity?tab=orders');
  await expect(chosen(page)).toHaveAccessibleName('Orders');
  await page.getByRole('button', { name: 'More', exact: true }).click();
  await page.getByRole('link', { name: /^Your orders/ }).click();
  await expect(page).toHaveURL(/view=orders$/);
});

test('All: the lines of one order share an orderId and are one row; a cancelled order is one row (critic H2, N2)', async ({ page }) => {
  await mock(page, {
    bank: { 'activity.list': () => ({ items: [...holdLines(), ...buyLines()], nextCursor: null }) },
  });
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(2);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual(['Bought BTC', 'Order cancelled']);
  expect(await amounts(page)).toEqual(['+0.0000999 BTC', '5.00 USDT']);
  const entry = page.getByTestId('money-entry');
  await expect(entry).toContainText('6.540908 USDT set aside');
  await expect(entry).toContainText('0.032542 USDT returned');
  await expect(page.getByTestId('money-act-note')).toHaveCount(0);
  expect(await page.getByTestId('if-money').innerText()).not.toContain('not listed');
  await snap(page, 'activity-all-trade-1440x900');
});

test('All: an older server with no orderId shows every line as its own row, with its real amount', async ({ page }) => {
  await mock(page, { bank: { 'activity.list': () => ({ items: olderServerLines(), nextCursor: null }) } });
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(5);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual([
    'Other activity',
    'Bought BTC',
    'Other activity',
    'Other activity',
    'Other activity',
  ]);
  expect(await amounts(page)).toEqual(['+0.032542', '+0.0000999 BTC', '−6.540908', '+5.00', '−5.00']);
});

test('All shows a resting order as one "Set aside" row, never as completed money gone', async ({ page }) => {
  await mock(page, {
    bank: { 'activity.list': () => ({ items: [holdLines()[1]], nextCursor: null }) },
  });
  await open(page, ALL);
  await expect(page.getByTestId('money-act__title')).toHaveText(['Set aside for an order']);
  expect(await texts(page.getByTestId('money-act__hold'))).toEqual(['Set aside']);
  await expect(page.getByTestId('money-act__done')).toHaveCount(0);
});

test("Activity rows take the kit's row height", async ({ page }) => {
  await mock(page);
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(10);
  expect(Math.round((await page.getByTestId('money-act').first().boundingBox()).height)).toBe(await appRow(page));
});

test('activity: rows in plain words, signed amounts, local time, completed', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  const api = await mock(page);
  await open(page, ALL);
  await expect(chosen(page)).toHaveAccessibleName('All');
  const rows = page.getByTestId('money-act');
  await expect(rows).toHaveCount(10);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual([
    'Received from @maya',
    'Bought BTC',
    'Sent to @ola',
    'Received',
    'Moved between your accounts',
    'Deposit',
    'Welcome test funds',
    'Payment sent',
    'Withdrawal',
    'Other activity',
  ]);
  await expect(page.locator('[data-testid="money-act"][data-kind="space_move"]').getByTestId('money-act__sub')).toContainText('In Rent');
  expect(await amounts(page)).toEqual([
    '+50.00',
    '−678.124',
    '−20.00',
    '+15.00',
    '−300.00',
    '+1,000.00',
    '+4,000.00',
    '−12.50',
    '−100.00',
    '+0.2 ETH',
  ]);
  const colour = (selector) =>
    page
      .locator(selector)
      .first()
      .evaluate((node) => getComputedStyle(node).color);
  expect(await colour('[data-testid="money-act"][data-kind="transfer_in"] [data-direction]')).toBe(await appColour(page, '--app-gain'));
  expect(await colour('[data-testid="money-act"][data-kind="transfer_out"] [data-direction]')).toBe(await appColour(page, '--app-text-1'));
  expect(await appColour(page, '--app-gain')).not.toBe(await appColour(page, '--app-text-1'));
  expect(await texts(page.getByTestId('money-act__time'))).toEqual([
    '14 Oct, 09:15',
    '14 Oct, 08:02',
    '13 Oct, 17:40',
    '13 Oct, 12:00',
    '12 Oct, 20:30',
    '12 Oct, 10:00',
    '10 Oct, 06:00',
    '9 Oct, 15:00',
    '8 Oct, 11:11',
    '7 Oct, 09:00',
  ]);
  expect(new Set(await texts(page.getByTestId('money-act__done')))).toEqual(new Set(['Completed', 'Filled']));
  expect(Math.round((await rows.first().boundingBox()).height)).toBe(await appRow(page));
  expect(await page.getByTestId('if-money').innerText()).not.toMatch(forbidden);

  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
  await snap(page, 'activity-loaded-1440x900');
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(rows).toHaveCount(13);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  expect((await texts(page.getByTestId('money-act__time'))).at(-1)).toBe('30 Dec 2025, 10:00');
  const asked = api.calls('activity.list').map((call) => call.input);
  expect(asked.filter((input) => input.cursor)).toEqual([{ limit: 50, cursor: 'cursor-2' }]);
  expect(asked.filter((input) => !input.cursor).every((input) => input.limit === 50)).toBe(true);
  expect(errors).toEqual([]);
});

test('activity screenshots at both sizes, and side by side with the OKX order centre', async ({ page }) => {
  await mock(page);
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(10);
  await shootBoth(page, 'activity-loaded');
  await page.screenshot({ path: join(shots, 'activity-loaded-full-1440.png'), fullPage: true });
  if (referenceActivity && existsSync(referenceActivity)) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: join(shots, 'activity-loaded-1440x900.png') });
    const ours = readFileSync(join(shots, 'activity-loaded-1440x900.png')).toString('base64');
    const theirs = readFileSync(referenceActivity).toString('base64');
    const compare = await page.context().newPage();
    await compare.setViewportSize({ width: 1440 + 1000, height: 940 });
    await compare.setContent(`<body style="margin:0;background:rgb(0 0 0);color:rgb(144 144 144);font:12px sans-serif;display:flex;gap:16px;padding:16px">
      <figure style="margin:0"><img src="data:image/png;base64,${ours}" style="width:1440px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">INTAFACED /money/activity (local test, mocked data)</figcaption></figure>
      <figure style="margin:0"><img src="data:image/png;base64,${theirs}" style="height:900px;display:block;border:1px solid rgb(46 46 46)"><figcaption style="padding-top:6px">Reference: OKX order centre capture</figcaption></figure></body>`);
    await compare.screenshot({ path: join(shots, 'activity-side-by-side-okx.png') });
    await compare.close();
  }
});

test('activity chips filter the rows, keep the address in step, and look further back when a tab is thin', async ({ page }) => {
  const api = await mock(page);
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(10);

  await chip(page, 'Deposits').click();
  await expect(page).toHaveURL(/\/money\/activity\?tab=deposits$/);
  await expect(page.getByTestId('money-act')).toHaveCount(4);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual(['Deposit', 'Welcome test funds', 'Withdrawal', 'Deposit']);
  expect(api.calls('activity.list').filter((call) => call.input?.cursor)).toHaveLength(1);

  await chip(page, 'Transfers').click();
  await expect(page).toHaveURL(/tab=transfers$/);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual([
    'Received from @maya',
    'Sent to @ola',
    'Received',
    'Moved between your accounts',
    'Payment sent',
    'Received from @sam',
  ]);
  await chip(page, 'Trades').click();
  await expect(page).toHaveURL(/\/money\/activity\?tab=trades$/);
  expect(await texts(page.getByTestId('money-act__title'))).toEqual(['Bought BTC', 'Bought ETH']);

  await page.goBack();
  await expect(chosen(page)).toHaveAccessibleName('Transfers');
});

test('a coin filter with no match in the pages read keeps Load more and does not claim there is none', async ({ page }) => {
  const line = (id, minutes, asset) => ({
    id,
    kind: 'transfer_in',
    direction: 'in',
    asset,
    amount: '5',
    postedAt: new Date(Date.UTC(2026, 9, 14, 12) - minutes * 60_000).toISOString(),
    txId: `tx-${id}`,
    counterparty: null,
    spaceName: null,
  });
  const pageOf = (n) => ({
    items: Array.from({ length: 5 }, (_, index) => line(`p${n}-${index}`, n * 10 + index, n === 6 && index === 4 ? 'BTC' : 'USDT')),
    nextCursor: n === 6 ? null : `cursor-${n + 1}`,
  });
  const api = await mock(page, {
    bank: { 'activity.list': (input) => pageOf(input?.cursor ? Number(input.cursor.split('-')[1]) : 1) },
  });
  await open(page, '/money/activity?tab=all&asset=BTC');
  const block = page.getByTestId('money-state');
  await expect(block).toContainText('Nothing matches in the lines read so far.');
  await expect(block).not.toContainText('No activity yet');
  await expect(block.locator('a')).toHaveCount(0);
  const more = page.getByRole('button', { name: 'Load more' });
  await expect(more).toBeVisible();
  expect(api.calls('activity.list').filter((call) => call.input?.cursor)).toHaveLength(4);
  await more.click();
  await expect(page.getByTestId('money-act')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
  await expect(block).toHaveCount(0);
  await open(page, '/money/activity?tab=deposits');
  await expect(block).toContainText('Nothing matches in the lines read so far.');
  await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible();
});

test('Trades with a coin filter and a full page of other fills says "latest 100", keeps the note, and does not say none', async ({
  page,
}) => {
  const fill = (index) => ({
    id: `x${index}`,
    order: `order-x${index}`,
    timestamp: Date.UTC(2026, 9, 14, 8) - index * 60_000,
    datetime: new Date(Date.UTC(2026, 9, 14, 8) - index * 60_000).toISOString(),
    symbol: 'ETH/USDT',
    type: 'market',
    side: 'buy',
    takerOrMaker: 'taker',
    price: '2600.00',
    amount: '0.5',
    cost: '1300.000000',
    fee: { cost: '0.00050000', currency: 'ETH', rate: '0.001' },
  });
  await mock(page, { rest: { 'account/trades': () => Array.from({ length: 100 }, (_, index) => fill(index + 1)) } });
  await open(page, '/money/activity?view=trades&asset=BTC');
  const block = page.locator('[data-slot="state-block"][data-kind="empty"]');
  await expect(block).toContainText('No BTC trades in your latest 100');
  await expect(block).not.toContainText('No trades yet');
  await expect(page.getByTestId('money-act-note')).toHaveText('Showing your latest 100 trades.');
});

test('activity empty: a way forward', async ({ page }) => {
  await mock(page, { bank: { 'activity.list': () => ({ items: [], nextCursor: null }) } });
  await open(page, ALL);
  const block = page.getByTestId('money-state');
  await expect(block).toContainText('No activity yet');
  await expect(block).toContainText('Trades, deposits and withdrawals show here.');
  await expect(page.getByTestId('money-month')).toContainText(/Records read, every date\s*0$/);
  await shootBoth(page, 'activity-empty');
  await block.getByRole('button', { name: 'Deposit' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('Trades with no trades says so, and Orders with no orders says so', async ({ page }) => {
  await mock(page, { rest: { 'account/trades': () => [], 'orders/open': () => [], 'orders/closed': () => [] } });
  await open(page, '/money/activity?view=trades');
  await expect(page.locator('[data-slot="state-block"][data-kind="empty"]')).toContainText('No trades yet');
  await open(page, '/money/activity?view=orders');
  const blocks = page.locator('[data-slot="state-block"][data-kind="empty"]');
  await expect(blocks).toHaveCount(2);
  expect(await texts(blocks)).toEqual(['No open orders.', 'No past orders.']);
});

test('a tab with nothing of its kind says so without a button', async ({ page }) => {
  await mock(page, {
    bank: { 'activity.list': () => ({ items: activityPage1().items.filter((item) => item.kind === 'deposit'), nextCursor: null }) },
  });
  await open(page, '/money/activity?tab=transfers');
  const block = page.getByTestId('money-state');
  await expect(block).toContainText('Nothing matches these filters.');
  await expect(block.locator('a')).toHaveCount(0);
});

test('activity error: inside the page with Try again; refusal in plain words', async ({ page }) => {
  let fail = true;
  await mock(page, { bank: { 'activity.list': () => (fail ? { status: 500, json: { error: 'x' } } : activityPage1()) } });
  await open(page, ALL);
  const block = page.locator('[data-slot="state-block"][data-kind="error"]');
  await expect(block).toContainText('Couldn’t load your activity');
  await shootBoth(page, 'activity-error');
  fail = false;
  await block.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('money-act')).toHaveCount(10);
});

test('activity refused: words, and the reference one tap away, never the raw code', async ({ page }) => {
  await mock(page, { bank: { 'activity.list': paused } });
  await open(page, ALL);
  const block = page.locator('[data-slot="state-block"][data-kind="refused"]');
  await expect(block).toContainText('Paused for account checks');
  await expect(page.getByText('Ref SCR-1')).toHaveCount(0);
  expect(await page.getByTestId('if-money').innerText()).not.toMatch(forbidden);
  await shootBoth(page, 'activity-refused');
  await block.getByRole('button', { name: 'For support', exact: true }).click();
  await expect(block).toContainText('Ref SCR-1');
});

test('activity loading shows 8 final-size skeleton rows; a failed "load more" keeps the rows', async ({ page }) => {
  const api = await mock(page, { bank: { 'activity.list': null } });
  await open(page, ALL);
  const reading = page.getByTestId('money-reading').locator('li');
  await expect(reading).toHaveCount(8);
  expect(Math.round((await reading.first().boundingBox()).height)).toBe(await appRow(page));
  await shootBoth(page, 'activity-loading');
  await api.release();
  await expect(page.getByTestId('money-act')).toHaveCount(10);
});

test('a failed "load more" keeps what is on screen and offers to try again', async ({ page }) => {
  let second = 'fail';
  await mock(page, {
    bank: {
      'activity.list': (input) =>
        input?.cursor ? (second === 'fail' ? { status: 500, json: { error: 'x' } } : activityPage2()) : activityPage1(),
    },
  });
  await open(page, ALL);
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByTestId('money-more__note')).toHaveText('Couldn’t load more. The rows above are kept.');
  await expect(page.getByTestId('money-act')).toHaveCount(10);
  second = 'ok';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('money-act')).toHaveCount(13);
});

test('activity detail: an older transaction whose history page fails ends in an error with Try again', async ({ page }) => {
  let second = 'fail';
  await mock(page, {
    bank: {
      'activity.list': (input) =>
        input?.cursor ? (second === 'fail' ? { status: 500, json: { error: 'x' } } : activityPage2()) : activityPage1(),
    },
  });
  await open(page, '/money/activity/b3');
  await expect(page.getByText('Couldn’t load this transaction.')).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  for (const [width, height] of [
    [390, 844],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await page.screenshot({ path: join(shots, `activity-detail-page-failed-${width}x${height}.png`) });
  }
  second = 'ok';
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText('@sam').first()).toBeVisible();
});

test('activity detail: a private note is saved once and shows as saved', async ({ page }) => {
  let attempts = 0;
  const api = await mock(page, {
    bank: {
      'activity.note.set': (input) => {
        attempts += 1;
        return { activityId: input.id, text: input.text, reportDescription: null, updatedAt: '2026-10-20T02:00:00.000Z' };
      },
    },
  });
  await open(page, '/money/activity/a6');
  const field = page.getByLabel('Your note');
  const save = page.getByRole('button', { name: 'Add a note' });
  await expect(save).toBeDisabled();
  await field.fill('Rent top-up');
  await save.click();
  await expect(page.getByRole('status').filter({ hasText: 'Note saved' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save note' })).toBeDisabled();
  const sent = api.calls('activity.note.set');
  expect(sent).toHaveLength(1);
  expect(sent[0].input).toMatchObject({ id: 'a6', text: 'Rent top-up' });
  expect(sent[0].input.commandId).toMatch(/^note-/);
  expect(attempts).toBe(1);
});

test('activity detail: a note with only spaces cannot be sent', async ({ page }) => {
  const api = await mock(page, {});
  await open(page, '/money/activity/a6');
  await page.getByLabel('Your note').fill('   ');
  await expect(page.getByRole('button', { name: 'Add a note' })).toBeDisabled();
  expect(api.calls('activity.note.set')).toHaveLength(0);
});

test('activity: a signed statement for a finished month downloads and shows its fingerprint', async ({ page }) => {
  const api = await mock(page, {
    bank: {
      'statements.export': (input) => ({
        format: input.format,
        filename: `intafaced-statement-${input.from.slice(0, 7)}.pdf`,
        contentType: 'application/pdf',
        bodyBase64: Buffer.from('%PDF-test').toString('base64'),
        sha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
        signature: 'sig',
        rowCount: 3,
        generatedAt: '2026-10-20T02:00:00.000Z',
        proof: {
          holderUserId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
          from: input.from,
          to: input.to,
          assetId: null,
          spaceId: null,
          report: 'statement',
          rowCount: 3,
          generatedAt: '2026-10-20T02:00:00.000Z',
          sha256: 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
        },
      }),
    },
  });
  await open(page, '/money/activity');
  await page
    .getByTestId('money-exports')
    .getByRole('button', { name: /^Statement,/ })
    .click();
  const panel = page.getByRole('dialog', { name: /^Statement,/ });
  await expect(panel).toBeVisible();
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Download statement' }).click();
  expect((await download).suggestedFilename()).toMatch(/^intafaced-statement-\d{4}-\d{2}\.pdf$/);
  await expect(panel.getByRole('status')).toContainText('3 lines');
  await expect(panel.getByRole('status')).toContainText('abcd ef01 2345');
  const sent = api.calls('statements.export');
  expect(sent).toHaveLength(1);
  expect(sent[0].input.from).toMatch(/^\d{4}-\d{2}-01T00:00:00\.000Z$/);
  expect(sent[0].input.to).toMatch(/T23:59:59\.999Z$/);
  expect(sent[0].input.format).toBe('pdf');
});

test('activity: this month is not offered as a statement', async ({ page }) => {
  await mock(page, {});
  await open(page, '/money/activity');
  await page
    .getByTestId('money-exports')
    .getByRole('button', { name: /^Statement,/ })
    .click();
  const panel = page.getByRole('dialog', { name: /^Statement,/ });
  const now = new Date();
  await panel.getByLabel('Month').fill(`${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`);
  await expect(panel.getByRole('button', { name: 'Download statement' })).toBeDisabled();
  await expect(panel.getByRole('status')).toContainText('over');
});

test('activity at 390 px: the chosen chip stays in the tab row when the counts arrive after it (#15703)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mock(page);
  let answer;
  const first = new Promise((resolve) => (answer = resolve));
  await page.route('**/api/bank/trpc/activity.list**', async (route) => {
    const input = new URL(route.request().url()).searchParams.get('input') ?? '';
    if (input.includes('cursor')) return;
    await first;
    await route.fallback();
  });
  await open(page, '/money/activity?tab=fees');
  await expect(chip(page, 'All')).toHaveText('All0');
  answer();
  await expect(chip(page, 'All')).toHaveText('All10+');
  await expect(chosen(page)).toHaveAccessibleName('Fees');
  const [tabBox, rowBox] = [await chosen(page).boundingBox(), await page.getByTestId('money-tabs').boundingBox()];
  expect(tabBox.x).toBeGreaterThanOrEqual(rowBox.x - 1);
  expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
});

test('activity: hide balances masks the amounts; no horizontal scroll at narrow widths', async ({ page }) => {
  await mock(page);
  await open(page, ALL);
  await expect(page.getByTestId('money-act')).toHaveCount(10);
  await page.evaluate(() => localStorage.setItem('intafaced.customer.view.v1', JSON.stringify({ hideBalances: true })));
  for (const size of [
    { width: 1280, height: 800 },
    { width: 1024, height: 800 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await open(page, ALL);
    await expect(page.getByTestId('money-act')).toHaveCount(10);
    expect([...new Set(await amounts(page))]).toEqual(['••••']);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    const wide = await page.evaluate(() =>
      [...document.querySelectorAll('[data-testid="if-money"] *')]
        .filter((node) => node.getBoundingClientRect().right > innerWidth + 1)
        .slice(0, 4)
        .map((node) => node.className || node.tagName),
    );
    expect(overflow, `${size.width}px, too wide: ${wide.join(' | ')}`).toBeLessThanOrEqual(0);
    await page.screenshot({ path: join(shots, `activity-${size.width}x${size.height}.png`) });
  }
  await open(page, '/money/activity?tab=fees');
  const active = chosen(page);
  await expect(active).toHaveAccessibleName('Fees');
  const [tabBox, rowBox] = [await active.boundingBox(), await page.getByTestId('money-tabs').boundingBox()];
  expect(tabBox.x).toBeGreaterThanOrEqual(rowBox.x - 1);
  expect(tabBox.x + tabBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);
  for (const tab of ['/money/activity?view=trades', '/money/activity?view=orders']) {
    await page.evaluate(() => localStorage.setItem('intafaced.customer.view.v1', JSON.stringify({ hideBalances: true })));
    await open(page, tab);
    const reveal = page.getByRole('button', { name: 'Show balances', exact: true });
    await expect(reveal).toBeVisible();
    await expect(page.getByTestId('money-trade-tab')).toHaveCount(0);
    expect(await page.getByTestId('if-money').innerHTML()).not.toMatch(/0\.00015|65,?083\.66|0\.00008/);
    const maskedOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(maskedOverflow, tab).toBeLessThanOrEqual(0);
    await reveal.click();
    await expect(page.getByTestId('money-trade-tab').locator('table').first()).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, tab).toBeLessThanOrEqual(0);
  }
});
