import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const FIGURES = {
  'BTC position size': '0.2468',
  'ETH position size': '3.1352',
  'BTC entry price': '41357.9',
  'ETH entry price': '2468.13',
  'BTC profit or loss': '4321.87',
  'ETH profit or loss': '-1975.31',
  'BTC buy order size': '0.1357',
  'BTC sell order size': '0.0864',
  'ETH buy order size': '1.9753',
  'spot USDC balance': '8642.17',
  'perp account balance': '31975.42',
  'perp free balance': '27531.86',
  'perp margin in use': '4443.56',
};
const ORDER_SIZES = {
  910001: FIGURES['BTC buy order size'],
  910002: FIGURES['BTC sell order size'],
  910003: FIGURES['ETH buy order size'],
};

async function publishFigures(page) {
  await page.route(/\/api\/v1\/venue\/(balances|positions|orders\/open|orders\/history|account-summary)(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    const json = structuredClone(answer.json);
    const path = new URL(r.url()).pathname;
    const sized = (order) => {
      const size = ORDER_SIZES[order.venueOrderId];
      return size ? { ...order, amount: size, remaining: size } : order;
    };
    if (path.endsWith('/positions'))
      json.value = json.value.map((p) => {
        const coin = p.symbol.split('-')[0];
        return {
          ...p,
          size: FIGURES[coin + ' position size'],
          entryPrice: FIGURES[coin + ' entry price'],
          unrealisedPnl: FIGURES[coin + ' profit or loss'],
        };
      });
    else if (path.endsWith('/orders/open')) json.value = json.value.map(sized);
    else if (path.endsWith('/orders/history')) json.orders = json.orders.map((one) => ({ ...one, order: sized(one.order) }));
    else if (path.endsWith('/balances'))
      json.value = json.value.map((b) =>
        b.asset === 'USDC'
          ? { ...b, free: FIGURES['spot USDC balance'], total: FIGURES['spot USDC balance'] }
          : b.asset === 'USDC-PERP'
            ? {
                ...b,
                free: FIGURES['perp free balance'],
                locked: FIGURES['perp margin in use'],
                total: FIGURES['perp account balance'],
                lockedBy: { ...b.lockedBy, margin: FIGURES['perp margin in use'] },
              }
            : b,
      );
    else
      json.value = {
        ...json.value,
        equity: FIGURES['perp account balance'],
        free: FIGURES['perp free balance'],
        usedMargin: FIGURES['perp margin in use'],
      };
    return route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: JSON.stringify(json) });
  });
}

const readable = (page) =>
  page.evaluate(() => {
    const out = [document.title];
    const skip = new Set(['class', 'style', 'd', 'viewBox', 'points', 'transform', 'src', 'href', 'id', 'data-testid']);
    for (const el of document.querySelectorAll('body, body *')) {
      for (const n of el.childNodes) if (n.nodeType === Node.TEXT_NODE && n.textContent.trim()) out.push(n.textContent);
      for (const a of el.attributes) if (!skip.has(a.name)) out.push(a.value);
      if ('value' in el && typeof el.value === 'string' && el.value) out.push(el.value);
    }
    return out;
  });

const places = (s) => (s.split('.')[1] ?? '').length;
function roundTo(figure, n) {
  const [whole, frac = ''] = figure.replace(/^-/, '').split('.');
  const drop = Math.max(frac.length - n, 0);
  const scale = 10n ** BigInt(drop);
  const kept = (BigInt(whole + frac) + (drop ? scale / 2n : 0n)) / scale;
  const s = kept.toString().padStart(n + 1, '0');
  return n ? s.slice(0, -n) + '.' + s.slice(-n) : s;
}

function figuresIn(pieces) {
  const seen = [];
  for (const piece of pieces) {
    const text = piece.replace(/(\d)[,   ](?=\d{3})/g, '$1');
    for (const [, token] of text.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)(?!\d)/g)) {
      if (token.replace('.', '').replace(/^0+/, '').length < 3) continue;
      for (const [name, figure] of Object.entries(FIGURES))
        if (places(token) <= places(figure) && roundTo(figure, places(token)) === token)
          seen.push(name + ' in "' + piece.trim().slice(0, 80) + '"');
    }
  }
  return seen;
}
const named = (seen) => [...new Set(seen.map((one) => one.split(' in "')[0]))].sort();

const MARKET_LINES = new Set(['', 'High', 'Low']);
const accountLines = (page) =>
  page
    .getByTestId('pc-host')
    .evaluateAll((hosts) => hosts.flatMap((host) => (host.getAttribute('data-price-lines') ?? '').split(' | ')))
    .then((titles) => titles.filter((title) => !MARKET_LINES.has(title)));

const layoutNames = (page) =>
  page
    .getByRole('navigation', { name: 'Layouts' })
    .getByRole('button')
    .evaluateAll((keys) => keys.filter((key) => !key.hasAttribute('aria-haspopup')).map((key) => key.textContent.trim()));

async function openLayout(page, name) {
  const tab = page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'true');
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
}

async function setPrivacy(page, on) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const item = page.getByRole('menuitemcheckbox', { name: 'Privacy mode' });
  await expect(item).toHaveAttribute('aria-checked', on ? 'false' : 'true');
  await item.click();
  await expect(item).toHaveAttribute('aria-checked', on ? 'true' : 'false');
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
}

async function scanLayouts(page, layouts) {
  const found = {};
  for (const name of layouts) {
    await openLayout(page, name);
    found[name] = { figures: figuresIn(await readable(page)), lines: await accountLines(page) };
  }
  return found;
}

test('desk at 1920x1080, Privacy mode: no layout shows a balance, size, entry price, order size or result, nor the account lines on a chart', async ({
  page,
}) => {
  await openDesk(page, 1920, 1080, async () => {
    await routeDeskSettings(page, 'ui.view');
    await publishFigures(page);
  });
  const layouts = await layoutNames(page);
  expect(layouts.length).toBeGreaterThan(1);

  const off = await scanLayouts(page, layouts);
  expect(named(Object.values(off).flatMap((one) => one.figures))).toEqual(Object.keys(FIGURES).sort());
  expect(Object.values(off).flatMap((one) => one.lines).length).toBeGreaterThan(0);

  await setPrivacy(page, true);
  const empty = Object.fromEntries(layouts.map((name) => [name, { figures: [], lines: [] }]));
  expect(await scanLayouts(page, layouts)).toEqual(empty);

  await page.reload();
  await page.getByRole('navigation', { name: 'Layouts' }).waitFor({ timeout: 10_000 });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  expect(await scanLayouts(page, layouts)).toEqual(empty);

  await setPrivacy(page, false);
  const back = await scanLayouts(page, layouts);
  expect(named(Object.values(back).flatMap((one) => one.figures))).toEqual(Object.keys(FIGURES).sort());
  expect(Object.values(back).flatMap((one) => one.lines).length).toBeGreaterThan(0);
});
