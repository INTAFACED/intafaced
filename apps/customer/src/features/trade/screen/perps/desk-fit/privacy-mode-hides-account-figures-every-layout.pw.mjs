import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Privacy mode on the whole desk at once: a component test looks at one part, so a new panel can leak with nothing failing.
// Here the account's figures are made unmistakable (TEST figures no market
// price comes near), every built-in layout is opened in turn, and none of them can be read anywhere on the page: its words,
// its labels and titles, its fields' values, nor the price lines on its charts. The same scan with Privacy mode off finds
// every one of them, so the scan is not blind; the choice holds after a reload, and turning it off brings them back.

/** The account's figures, TEST and distinct from every market figure the demo world shows. */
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

/** The seeded trader's venue reads, answered with the figures above in place of the seeded ones. */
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

/** Every piece of the page a person or a reader can read: its words, its labels, titles and other attributes, its fields' values. */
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
/** A decimal string rounded half up to n places, in strings and bigint only. */
function roundTo(figure, n) {
  const [whole, frac = ''] = figure.replace(/^-/, '').split('.');
  const drop = Math.max(frac.length - n, 0);
  const scale = 10n ** BigInt(drop);
  const kept = (BigInt(whole + frac) + (drop ? scale / 2n : 0n)) / scale;
  const s = kept.toString().padStart(n + 1, '0');
  return n ? s.slice(0, -n) + '.' + s.slice(-n) : s;
}

/**
 * The figures that can be read in the pieces, each with where: a number of three significant digits or more that equals a
 * figure rounded to the number's own places (grouping and sign aside) shows that figure.
 */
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

/** Only the market's own lines (the day's high and low) may stay on a chart in Privacy mode. */
const MARKET_LINES = new Set(['', 'High', 'Low']);
/** The price lines drawn on the desk's charts that are the account's, by title. */
const accountLines = (page) =>
  page
    .getByTestId('pc-host')
    .evaluateAll((hosts) => hosts.flatMap((host) => (host.getAttribute('data-price-lines') ?? '').split(' | ')))
    .then((titles) => titles.filter((title) => !MARKET_LINES.has(title)));

/** The built-in layouts, by name: the strip's tabs (each tab's menu key aside). */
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

/** Privacy mode from the settings key's menu. */
async function setPrivacy(page, on) {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const item = page.getByRole('menuitemcheckbox', { name: 'Privacy mode' });
  await expect(item).toHaveAttribute('aria-checked', on ? 'false' : 'true');
  await item.click();
  await expect(item).toHaveAttribute('aria-checked', on ? 'true' : 'false');
  await page.keyboard.press('Escape');
  await expect(item).toHaveCount(0);
}

/** Each layout opened in turn: the figures read on it and the account's lines on its charts. */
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

  // Off: the scan reads every figure somewhere on the desk, and the account's lines are on its charts.
  const off = await scanLayouts(page, layouts);
  expect(named(Object.values(off).flatMap((one) => one.figures))).toEqual(Object.keys(FIGURES).sort());
  expect(Object.values(off).flatMap((one) => one.lines).length).toBeGreaterThan(0);

  // On: no layout shows any of them, nor the account's lines.
  await setPrivacy(page, true);
  const empty = Object.fromEntries(layouts.map((name) => [name, { figures: [], lines: [] }]));
  expect(await scanLayouts(page, layouts)).toEqual(empty);

  // The choice holds after a reload.
  await page.reload();
  await page.getByRole('navigation', { name: 'Layouts' }).waitFor({ timeout: 10_000 });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  expect(await scanLayouts(page, layouts)).toEqual(empty);

  // Off again: every figure and the account's lines come back.
  await setPrivacy(page, false);
  const back = await scanLayouts(page, layouts);
  expect(named(Object.values(back).flatMap((one) => one.figures))).toEqual(Object.keys(FIGURES).sort());
  expect(Object.values(back).flatMap((one) => one.lines).length).toBeGreaterThan(0);
});
