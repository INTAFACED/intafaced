import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const SHEET = '[data-testid="perps-floating-ticket"]';
const PART = '.pd-phone-part:not([hidden]) [data-testid="perps-ticket"]';
const keys = (page, where) =>
  page.evaluate((where) => {
    const sheet = document.querySelector(where);
    const review = sheet && [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Review long');
    const close = sheet?.querySelector('button[aria-label="Close order ticket"]');
    const box = sheet?.getBoundingClientRect();
    return [review, ...(where.includes('floating') ? [close] : [])].map((key) => {
      if (!key || !box) return { name: key ? key.textContent.trim() || key.getAttribute('aria-label') : 'missing', whole: false };
      const r = key.getBoundingClientRect();
      const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
      const inside =
        r.height > 0 &&
        r.top >= Math.max(0, box.top) - 0.5 &&
        r.bottom <= Math.min(innerHeight, box.bottom) + 0.5 &&
        r.left >= -0.5 &&
        r.right <= innerWidth + 0.5;
      return {
        name: key.getAttribute('aria-label') ?? key.textContent.trim(),
        whole: inside && !!hit && key.contains(hit),
        at: {
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          box: [Math.round(box.top), Math.round(box.bottom)],
          window: innerHeight,
        },
      };
    });
  }, where);

const scrollToEnd = (page, where) =>
  page.evaluate((where) => {
    const sheet = document.querySelector(where);
    if (where.includes('floating')) {
      for (const el of [sheet, ...sheet.querySelectorAll('*')]) if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    } else sheet.querySelector('[data-testid="venue-ticket"]').scrollIntoView({ block: 'end' });
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  }, where);

const expectWhole = async (page, where, when) => {
  for (const key of await keys(page, where))
    expect(key.whole, `${key.name} whole and pressable ${when}: ${JSON.stringify(key.at)}`).toBe(true);
};

for (const [width, height] of [
  [390, 844],
  [390, 508],
])
  for (const type of ['Limit', 'Market'])
    for (const where of ['part', 'sheet'])
      test(`desk at ${width}x${height}: a ${type} order ticket ${where === 'part' ? 'in the Order part keeps Review long' : 'over a desk with no Order panel keeps Review long and its ×'} whole and pressable, a size typed and scrolled to its end`, async ({
        page,
      }) => {
        await openDesk(page, width, height, () =>
          page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
            const r = route.request();
            const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
            if (!answer) return route.fallback();
            return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
          }),
        );
        const tabs = page.getByTestId('perps-phone-tabs');
        if (where === 'sheet') {
          await showPart(page, 'Order');
          await page.getByTestId('perps-ticket').getByRole('button', { name: 'Panel menu' }).click();
          await page.getByRole('menu').getByRole('menuitem', { name: 'Remove panel', exact: true }).click();
          await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toHaveCount(0);
          await showPart(page, 'Chart');
        }
        await page.getByTestId('perps-chart-long').click();
        const selector = where === 'sheet' ? SHEET : PART;
        if (where === 'part') {
          await expect(tabs.getByRole('button', { name: 'Order', exact: true })).toHaveAttribute('aria-pressed', 'true');
          await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(0);
        }
        await expect(page.locator(selector)).toBeVisible();
        await expectWhole(page, selector, 'as it opens');

        const ticket = where === 'sheet' ? page.locator(SHEET).getByTestId('perps-ticket') : page.locator(PART);
        await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
        await page.getByRole('option', { name: type, exact: true }).click();
        if (type === 'Limit') await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
        await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
        await expect(ticket.getByTestId('perps-ticket-estimate')).toBeVisible();
        await expectWhole(page, selector, 'with a size typed');

        await scrollToEnd(page, selector);
        await expectWhole(page, selector, 'scrolled to its end');

        await expect(ticket.getByRole('alert')).toHaveCount(0);
        await ticket.getByRole('button', { name: 'Review long', exact: true }).click({ timeout: 5_000 });
        const refused = ticket.getByRole('alert').first();
        await expect(refused).toBeVisible();
        await refused.scrollIntoViewIfNeeded();
        await expect(refused).toBeInViewport();
        await expectWhole(page, selector, 'once the venue answers the review');
      });
