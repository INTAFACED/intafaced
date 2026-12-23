import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activityPage1,
  activityPage2,
  balances,
  cashOnlySummary,
  closedOrders,
  fills,
  holdLines,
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

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle|\broom\b|\bledger\b|\btier\b/i;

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
const expectHero = (page, text) => expect.poll(() => heroText(page).catch(() => null), { timeout: 7000 }).toBe(text);
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim().replace(/\s+/g, ' ')));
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
  await expect(page.getByTestId('money-actions').getByRole('link')).toHaveCount(0);
  expect(api.calls('rest:account/balance')).toHaveLength(0);
  await shootBoth(page, 'portfolio-refused');
});

const notVerified = {
  status: 403,
  json: {
    error: { message: 'kyc required', code: -32003, data: { code: 'FORBIDDEN', intafacedCode: 'denied.kyc_required', httpStatus: 403 } },
  },
};

test('not verified yet: the balance card says to verify with its reference, and is never blank (#10596)', async ({ page }) => {
  await mock(page, { bank: { 'portfolio.summary': notVerified, 'activity.list': notVerified } });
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
  const activity = await page.getByTestId('if-money').innerText();
  expect(activity).not.toMatch(/could not be read|kyc|denied/i);
  await shootBoth(page, 'activity-not-verified');
  await page.setViewportSize({ width: 390, height: 844 });
  await snap(page, 'activity-not-verified-390x844');
});

test('a spaces answer with a balance that is not a decimal is not read: no account is shown from it', async ({ page }) => {
  const unread = { ...spaces()[0], kind: 'named', id: 'sp-unread-test', name: 'Unread TEST', balance: 'not-a-number' };
  await mock(page, { bank: { 'spaces.list': () => [...spaces(), unread] } });
  await open(page);
  await expectHero(page, '$12,481.91');
  await expect(page.locator('#accounts')).toHaveCount(0);
  await expect(page.getByText('Unread TEST')).toHaveCount(0);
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
  await expect(usdt.locator('td[data-col="available"]')).toHaveText(['3,795']);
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

const ALL = '/money/activity?tab=all';

test('All shows a resting order as one "Set aside" row, never as completed money gone', async ({ page }) => {
  await mock(page, {
    bank: { 'activity.list': () => ({ items: [holdLines()[1]], nextCursor: null }) },
  });
  await open(page, ALL);
  await expect(page.getByTestId('money-act__title')).toHaveText(['Set aside for an order']);
  expect(await texts(page.getByTestId('money-act__hold'))).toEqual(['Set aside']);
  await expect(page.getByTestId('money-act__done')).toHaveCount(0);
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
