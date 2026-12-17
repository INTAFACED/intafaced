import { expect, test } from '@playwright/test';
import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const AT = '2026-12-01T00:00:00.000Z';
const BETA_DESK_ORDER_OVER_RECENT_ORDERS = {
  layouts: [],
  active: null,
  deleted: [],
  perps: {
    active: 'beta-desk',
    layouts: [
      {
        id: 'beta-desk',
        name: 'Beta desk',
        savedAt: AT,
        desk: {
          v: 2,
          columns: 24,
          panels: [
            ['account', 'account', 0, 0, 6, 10],
            ['markets', 'watchlist', 0, 10, 6, 14],
            ['chart', 'chart', 6, 0, 12, 14],
            ['positions', 'positions', 6, 14, 12, 10],
            ['order', 'order-entry', 18, 0, 6, 18],
            ['orders', 'orders', 18, 18, 6, 6],
          ].map(([id, type, x, y, w, h]) => ({ id, type, settings: {}, grid: { x, y, w, h } })),
        },
      },
    ],
  },
};

const SEEN = ['Size (BTC)', 'Price', 'Review long'];

test('desk at 1440x900, Order panel over Recent orders: typing a size in a Limit ticket keeps Size, Price and Review long in view', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, async () => {
    await routeDeskSettings(page, 'trade.desk.layouts', BETA_DESK_ORDER_OVER_RECENT_ORDERS);
    await page.route(/\/api\/v1\/venue\/balances(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const noMargin = answer.json.value.map((b) => (b.asset === 'USDC-PERP' ? { ...b, free: '0', total: '0' } : b));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value: noMargin } });
    });
    await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
      if (!answer) return route.fallback();
      const fees = { marginBalance: 'USDC-PERP', makerFeeBps: { known: true, value: '1' }, takerFeeBps: { known: true, value: '3' } };
      const priced = answer.json.value.map((m) => (m.symbol === 'BTC-PERP' ? { ...m, ...fees } : m));
      return route.fulfill({ status: answer.status, json: { ...answer.json, value: priced } });
    });
  });
  const ticket = page.locator('[data-testid="perps-ticket"]').filter({ visible: true }).first();
  await expect(ticket).toBeVisible();
  await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
  await page.getByRole('option', { name: 'Limit', exact: true }).click();
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  await expect(ticket.getByTestId('venue-ticket-summary')).toBeAttached();
  await expect(ticket.getByTestId('venue-margin-short')).toBeVisible();
  await ticket.evaluate(() => {
    for (const box of [document.scrollingElement, ...document.querySelectorAll('*')]) if (box.scrollTop) box.scrollTop = 0;
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

  const seen = await ticket.evaluate((panel, names) => {
    const body = panel.closest('.pd-panel-body') ?? panel;
    const room = body.getBoundingClientRect();
    const find = (name) =>
      name === 'Review long'
        ? [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === name)
        : name === 'Reduce-only'
          ? [...panel.querySelectorAll('label, [role="checkbox"], button')].find((b) => b.textContent.trim() === name)
          : (panel.querySelector(`input[aria-label="${name}"]`) ??
            [...panel.querySelectorAll('label')].find((l) => l.textContent.trim() === name)?.control);
    return {
      room: { top: Math.round(room.top), bottom: Math.round(room.bottom) },
      fields: panel.querySelector('.pdt-fields')?.getBoundingClientRect().toJSON(),
      keys: names.map((name) => {
        const el = find(name);
        if (!el) return { name, whole: false, missing: true };
        const r = el.getBoundingClientRect();
        let inside = r.height > 0 && r.top >= room.top - 0.5 && r.bottom <= Math.min(room.bottom, innerHeight) + 0.5;
        for (let box = el.parentElement; box && inside; box = box.parentElement) {
          if (getComputedStyle(box).overflowY === 'visible') continue;
          const b = box.getBoundingClientRect();
          inside = r.top >= b.top - 0.5 && r.bottom <= b.bottom + 0.5;
        }
        const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
        const own = !!hit && (el === hit || el.contains(hit) || hit.contains(el) || el.closest('label')?.contains(hit));
        return { name, whole: inside && own, top: Math.round(r.top), bottom: Math.round(r.bottom) };
      }),
    };
  }, SEEN);
  for (const key of seen.keys) expect(key.whole, `${key.name} in view without scrolling: ${JSON.stringify(seen)}`).toBe(true);
});
