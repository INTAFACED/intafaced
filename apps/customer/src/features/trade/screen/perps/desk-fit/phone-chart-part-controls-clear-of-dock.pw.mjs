import { expect, test } from '@playwright/test';
import { connectDeskWallet, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// Every control the shown part draws, by the part of it that shows (cut to the boxes that clip it), that meets the app's
// dock or Long and Short at rest.
const controlsUnderBars = (page) =>
  page.evaluate(() => {
    const bars = [
      document.querySelector('nav[aria-label="Customer doors on phone"]'),
      document.querySelector('[data-testid="venue-phone-bar"]'),
    ].flatMap((bar) => (bar && bar.getBoundingClientRect().height > 0 ? [bar.getBoundingClientRect()] : []));
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      let [l, t, rt, b] = [r.left, r.top, r.right, r.bottom];
      for (let up = el.parentElement; up; up = up.parentElement) {
        const s = getComputedStyle(up);
        if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
        const q = up.getBoundingClientRect();
        [l, t, rt, b] = [Math.max(l, q.left), Math.max(t, q.top), Math.min(rt, q.right), Math.min(b, q.bottom)];
      }
      return { l, t, r: rt, b };
    };
    const part = document.querySelector('.pd-phone-part:not([hidden])');
    return [...part.querySelectorAll('button,a[href],input:not([type=hidden]),select,textarea,[role=button]')].flatMap((el) => {
      const p = shown(el);
      if (p.r - p.l <= 2 || p.b - p.t <= 2 || p.b <= 0 || p.t >= innerHeight) return [];
      const under = bars.some(
        (q) => Math.min(p.r, q.right) - Math.max(p.l, q.left) > 2 && Math.min(p.b, q.bottom) - Math.max(p.t, q.top) > 2,
      );
      const name = el.dataset.testid || el.getAttribute('aria-label') || el.textContent.trim().slice(0, 30);
      return under ? [`${name} (shows ${Math.round(p.t)} to ${Math.round(p.b)})`] : [];
    });
  });

async function open(page, path, { wallet }) {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await page.goto(path);
  if (wallet) await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  await expect(page.locator('.pd-phone-part[data-tab="chart"]:not([hidden])')).toBeVisible();
}

test('spot desk at 390x844: the Chart part draws no control under the dock at rest, Order on chart included (issue 14955)', async ({
  page,
}) => {
  await open(page, '/trade/spot/PURR-USDC', { wallet: true });
  await expect(page.getByRole('button', { name: 'Order on chart' })).toBeAttached();
  expect(await controlsUnderBars(page)).toEqual([]);
});

test('perp desk at 390x844 with no wallet: Make a wallet to trade is never under the dock, and is pressable (issue 14955)', async ({
  page,
}) => {
  await open(page, '/trade/futures', { wallet: false });
  const makeWallet = page.getByTestId('venue-next-step-wallet');
  await expect(makeWallet).toBeAttached();
  expect(await controlsUnderBars(page)).toEqual([]);
  await makeWallet.scrollIntoViewIfNeeded();
  expect(await controlsUnderBars(page)).toEqual([]);
  const lands = await makeWallet.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el.contains(hit) ? 'itself' : `${hit?.tagName}.${hit?.className}`;
  });
  expect(lands).toBe('itself');
});
