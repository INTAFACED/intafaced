import { expect, test } from '@playwright/test';
import { connectDemoWallet, prepareDemoPage, startDemoNode } from '../../tests/demo-world/page.mjs';

const REFUSAL = { code: 'one_figure.unanswered', message: 'The demo world has no answer for this call.' };
const NUMBER = /[-+−]?\$?\d[\d,]*(?:\.\d+)?/;

const venueRow = (cells, column) => ({
  press: '[data-testid="standing-worked-out"] > summary',
  within: '[data-testid="source-venue"]',
  row: cells,
  column,
});
const SUMMIT_RESULT_COLUMN = 'Open P&L';
const deskPosition = (market, column) => ({ within: '[data-testid="venue-positions"]', row: [market], column });
const allPositions = (market, column) => ({ within: '[data-testid="positions-all"]', row: [market], column });
const homePosition = (market, column) => ({
  press: '[data-testid="portfolio-positions"]',
  within: '[data-testid="home-open"]',
  row: [market],
  column,
});

const FIGURES = [
  {
    name: 'margin the venue holds',
    rooms: {
      '/home': { press: '[data-testid="home-spendable"]', within: '[data-testid="home-spendable-sheet"]', css: '[data-locked-amount]' },
      '/money': { label: 'Locked' },
      '/trade/futures': { label: 'Margin in use' },
      '/trade/positions': { css: '[data-metric="used"]' },
    },
  },
  {
    name: 'free margin on the perp account',
    rooms: {
      '/money': venueRow(['USDC', 'Perp account'], 'Free'),
      '/trade/futures': { label: 'Free to trade' },
      '/trade/positions': { css: '[data-metric="free"]' },
    },
  },
  {
    name: 'perp account equity',
    rooms: {
      '/money': venueRow(['USDC', 'Perp account'], 'Total'),
      '/trade/futures': { css: '[data-testid="perps-account-equity"]' },
      '/trade/positions': { css: '[data-metric="equity"]' },
    },
  },
  {
    name: 'net worth',
    rooms: { '/home': { label: 'Total balance' }, '/money': { css: '[data-testid="assets-total"] [data-testid="standing-figure"]' } },
  },
  {
    name: 'spot USDC free',
    rooms: {
      '/money': venueRow(['USDC', 'USD Coin'], 'Free'),
      '/trade/futures': { within: '[data-testid="venue-balances"]', row: ['USDC'], column: 'Free' },
      '/trade/spot/PURR-USDC': { label: 'Free' },
    },
  },
  ...['BTC-PERP', 'ETH-PERP'].flatMap((market) => [
    {
      name: `${market} position value`,
      rooms: {
        '/trade/futures': deskPosition(market, 'Mkt val'),
        '/trade/positions': allPositions(market, 'Notional'),
      },
    },
    {
      name: `${market} open result`,
      rooms: {
        '/home': homePosition(market, 'Unrealised P&L'),
        '/trade/futures': deskPosition(market, SUMMIT_RESULT_COLUMN),
        '/trade/positions': allPositions(market, 'Unrealised P&L'),
      },
    },
    {
      name: `${market} mark`,
      rooms: {
        '/home': homePosition(market, 'Mark'),
        '/trade/futures': deskPosition(market, 'Mark'),
        '/trade/positions': allPositions(market, 'Mark'),
      },
    },
  ]),
];

function shown(page, how) {
  return page.evaluate(
    ({ how, number }) => {
      const seen = (el) => el?.checkVisibility() === true;
      const scope = how.within ? [...document.querySelectorAll(how.within)].find(seen) : document.querySelector('main');
      if (!seen(scope)) return null;
      if (how.css) return [...scope.querySelectorAll(how.css)].find(seen)?.innerText ?? null;
      if (how.column) {
        const table = scope.matches('table') ? scope : scope.querySelector('table');
        const at = [...(table?.querySelectorAll('thead th') ?? [])].findIndex((th) => th.textContent.trim() === how.column);
        const lines = (cell) => cell.innerText.split('\n').map((s) => s.trim());
        const row = [...(table?.querySelectorAll('tbody tr') ?? [])].find(
          (tr) => tr.cells[0] && how.row.every((word) => lines(tr.cells[0]).includes(word)),
        );
        return at < 0 || !row ? null : (row.cells[at]?.innerText ?? null);
      }
      const lines = scope.innerText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const at = lines.indexOf(how.label);
      if (at < 0) return null;
      const pick = new RegExp(how.pick ?? number);
      return lines.slice(at + 1, at + 4).find((line) => pick.test(line)) ?? null;
    },
    { how, number: NUMBER.source },
  );
}

function amount(text, pick) {
  const found = text === null ? null : new RegExp(pick ?? NUMBER.source).exec(text);
  if (!found) return null;
  const digits = (found[1] ?? found[0]).replace(/[$,]/g, '').replace('\u2212', '-');
  return { text, value: Number(digits), decimals: digits.split('.')[1]?.length ?? 0 };
}

function disagree(read) {
  const values = Object.values(read);
  if (values.some((v) => v === null)) return true;
  const unit = 10 ** -Math.min(...values.map((v) => v.decimals));
  const spread = Math.max(...values.map((v) => v.value)) - Math.min(...values.map((v) => v.value));
  return spread > unit / 2 + 1e-9;
}

let node;
test.beforeAll(async () => {
  node = await startDemoNode();
});
test.afterAll(async () => node?.close());

for (const figure of FIGURES) {
  // Catches: one figure (margin held, free margin, equity, net worth, a balance, a position's value, result or mark)
  // shown with one value in one room and another value, or none, in another room that names the same figure, as when
  // Home's Locked in trades read 0 while Money and the desk showed the perp account's margin.
  test(`${figure.name} is one value in every room that shows it`, async ({ page }) => {
    test.setTimeout(150000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: REFUSAL });
    const read = {};
    for (const [path, how] of Object.entries(figure.rooms)) {
      await page.goto(path);
      // At most five seconds: the trading desk asks for prices as long as it is open, so its network never falls silent.
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {});
      await connectDemoWallet(page, { signedIn: true });
      const key = how.press && page.locator(how.press);
      if (key && !(await key.evaluate((node) => node.closest('details')?.open === true))) await key.click();
      let last = null;
      const settled = async () => {
        const now = amount(await shown(page, how), how.pick);
        const same = now !== null && now.text === last?.text;
        last = now;
        return same;
      };
      await expect
        .poll(settled, { timeout: 20000, intervals: [1000] })
        .toBe(true)
        .catch(() => {});
      read[path] = last;
    }
    const said = Object.fromEntries(Object.entries(read).map(([path, v]) => [path, v?.text ?? 'not shown']));
    expect(disagree(read) ? said : 'one value', `${figure.name} as each room shows it`).toBe('one value');
  });
}
