import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13370: on a phone the order ticket opens over the desk along the window's foot. From the moment it opens until the
// order is reviewed, Review long and its × are whole and pressable: inside the window and the ticket's own box, the one
// thing drawn at their centre, for Limit and Market with a size typed, with the window at its full height and with a
// keyboard up (508px), and with whatever the ticket holds scrolled to its end.
const keys = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="perps-floating-ticket"]');
    const close = sheet?.querySelector('button[aria-label="Close order ticket"]');
    const review = sheet && [...sheet.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Review long');
    const box = sheet?.getBoundingClientRect();
    return [close, review].map((key) => {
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
          sheet: [Math.round(box.top), Math.round(box.bottom)],
          window: innerHeight,
        },
      };
    });
  });

/** Every box in the ticket that scrolls, scrolled to its end, as a thumb drags it. */
const scrollToEnd = (page) =>
  page.evaluate(() => {
    const sheet = document.querySelector('[data-testid="perps-floating-ticket"]');
    for (const el of [sheet, ...sheet.querySelectorAll('*')]) if (el.scrollHeight > el.clientHeight + 1) el.scrollTop = el.scrollHeight;
    return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  });

const expectWhole = async (page, when) => {
  for (const key of await keys(page)) expect(key.whole, `${key.name} whole and pressable ${when}: ${JSON.stringify(key.at)}`).toBe(true);
};

for (const [width, height] of [
  [390, 844],
  [390, 508],
])
  for (const type of ['Limit', 'Market'])
    test(`desk at ${width}x${height}: a ${type} order ticket keeps Review long and its × whole and pressable, a size typed and scrolled to its end`, async ({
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
      await page.getByTestId('perps-chart-long').click();
      const sheet = page.getByTestId('perps-floating-ticket');
      await expect(sheet).toBeVisible();
      await expectWhole(page, 'as it opens');

      const ticket = page.getByTestId('perps-ticket');
      await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
      await ticket.getByRole('option', { name: type, exact: true }).click();
      if (type === 'Limit') await ticket.getByRole('textbox', { name: 'Price', exact: true }).fill('59000');
      await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
      await expect(ticket.getByTestId('perps-ticket-estimate')).toBeVisible();
      await expectWhole(page, 'with a size typed');

      await scrollToEnd(page);
      await expectWhole(page, 'scrolled to its end');

      // The press is answered in the ticket: the demo world gives no preview (a limit order comes back refused by the venue,
      // a market order with no mark asks for a price), and its words come into view with the keys still whole beside them.
      await expect(ticket.getByRole('alert')).toHaveCount(0);
      await ticket.getByRole('button', { name: 'Review long', exact: true }).click({ timeout: 5_000 });
      const refused = ticket.getByRole('alert').first();
      await expect(refused).toBeVisible();
      await refused.scrollIntoViewIfNeeded();
      await expect(refused).toBeInViewport();
      await expectWhole(page, 'once the venue answers the review');
    });
