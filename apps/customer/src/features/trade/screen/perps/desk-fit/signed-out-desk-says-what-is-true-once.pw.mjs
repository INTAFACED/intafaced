import { node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

const PUBLIC_FACTS = { maxLeverage: '40', funding1h: '0.0000125', openInterest: '1704467674.7' };
const DAY = {
  symbol: 'BTC-PERP',
  last: '59990',
  mark: '59990',
  open: '63803',
  change: '-3813',
  changePct: '-0.0598',
  quoteVolume: '2845123456.7',
};
const NONE = Object.fromEntries(['high', 'low', 'baseVolume', 'bid', 'ask', 'spread'].map((name) => [name, null]));

async function openSignedOut(page, width, height) {
  await page.setViewportSize({ width, height });
  page.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log('DBG console', m.type(), m.text().slice(0, 1500)));
  page.on('pageerror', (e) => console.log('DBG pageerror', String(e.stack ?? e).slice(0, 2500)));
  page.on('crash', () => console.log('DBG crash'));
  page.on('framenavigated', (f) => f === page.mainFrame() && console.log('DBG nav', f.url()));
  await prepareDemoPage(page, {
    signedIn: false,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.route(/\/api\/v1\/venue\/market-states(\?|$)/, (route) => {
    const { json } = demoAnswer(route.request().url(), 'GET', null, { signedIn: false, now: DEMO_NOW });
    const markets = json.value.markets.map((one) => (one.symbol === 'BTC-PERP' ? { ...one, ...PUBLIC_FACTS } : one));
    return route.fulfill({ json: { ...json, value: { ...json.value, markets } } });
  });
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
    route.fulfill({
      json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: { 'BTC-PERP': { ...NONE, ...DAY } } },
    }),
  );
  await page.goto('/trade/futures');
  await expect(page.getByTestId('perps-strip-change')).toBeVisible({ timeout: 30_000 });
}

// Catches: a visitor told that the venue publishes nothing about a contract whose facts the public door gives, or told to sign in once per figure; the parts pass their own tests one at a time, and only the whole desk shows the wall.
for (const [width, height] of [
  [1440, 900],
  [2560, 1440],
])
  test(`desk at ${width}x${height}: a signed-out visitor reads the public figures, one line that signing in shows the rest, and never that the venue publishes nothing`, async ({
    page,
  }) => {
    await openSignedOut(page, width, height);
    await expect(page.getByTestId('perps-strip-change')).toContainText('−5.98%');
    const layouts = page.getByTestId('perps-layouts').getByRole('button');
    for (const name of await layouts.allInnerTexts()) {
      if (!['Summit', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Trade'].includes(name.trim())) continue;
      console.log('DBG layout', name);
      await layouts.filter({ hasText: name }).first().click();
      await expect(page.getByText(/not published|publishes no|does not publish/i).filter({ visible: true }), name).toHaveCount(0);
    }
    await layouts.filter({ hasText: 'Summit' }).first().click({ timeout: 8_000 }).catch(async (e) => {
      console.log('DBG click failed', String(e).slice(0, 400));
      const said = await Promise.race([
        page.evaluate(() => document.body.innerText.slice(0, 1500) + ' ||| ' + document.querySelectorAll('[data-testid="perps-layouts"]').length + ' strips, phone tabs ' + document.querySelectorAll('[data-testid="perps-phone-tabs"]').length + ' html ' + document.body.innerHTML.length),
        new Promise((done) => setTimeout(() => done('PAGE FROZEN'), 5_000)),
      ]);
      console.log('DBG body', said);
      throw e;
    });
    const rules = page.getByTestId('venue-public-rules').first();
    await rules.scrollIntoViewIfNeeded();
    await expect(rules).toContainText('59,990');
    await expect(rules).toContainText('40x');
    await expect(rules).toContainText('0.00125%');
    await expect(rules.getByText(/sign in/i)).toHaveCount(1);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/visitor-${width}.png` });
  });
