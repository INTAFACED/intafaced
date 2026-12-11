import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13370: on a phone the order ticket comes up from the chart's Long. From the moment it comes up until the order is
// reviewed, Review long is whole and pressable: inside the window and the ticket's own box, the one thing drawn at its
// centre, for Limit and Market with a size typed, with the window at its full height and with a keyboard up (508px), and
// with the ticket scrolled to its end. Since issue 12942 a phone shows one part of the desk at a time, and Long shows the
// Order part; on a layout with no Order panel it opens the ticket over the desk along the window's foot, and there its ×
// is held the same way.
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

/**
 * Scrolled to the ticket's end, as a thumb drags it: in the sheet every box that scrolls, to its end; in the Order part
 * the page, until the ticket's card ends at the window's foot.
 */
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
        // The wallet signs each order, so Review is open without a trading session.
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
          // The Order panel removed from its own menu, as a person does: Long then has no part to show and opens the sheet.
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

        // The press is answered in the ticket: the demo world gives no preview (a limit order comes back refused by the
        // venue, a market order with no mark asks for a price), and its words come into view with the keys still whole.
        await expect(ticket.getByRole('alert')).toHaveCount(0);
        await ticket.getByRole('button', { name: 'Review long', exact: true }).click({ timeout: 5_000 });
        const refused = ticket.getByRole('alert').first();
        await expect(refused).toBeVisible();
        await refused.scrollIntoViewIfNeeded();
        await expect(refused).toBeInViewport();
        await expectWhole(page, selector, 'once the venue answers the review');
      });
