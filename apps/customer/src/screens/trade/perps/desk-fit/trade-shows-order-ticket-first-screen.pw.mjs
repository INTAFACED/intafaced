import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13097, the redesign's way (issue 13830, S13): the desk opens on Trade, and on a 1920x1080, 1440x900 or 1710x985
// computer one press on the chart's Buy (Long) or Short, with nothing scrolled, opens the order ticket over the desk with
// that side chosen: the side keys, the size, the price and Review, each whole inside the window, inside the ticket and
// with nothing over it. A trader who can send an order (here the wallet signs each one, as the venue's status says) sees
// Review; one with no trading session yet sees the key that starts one in its place.
for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
  [1710, 985],
])
  for (const signer of ['owner_wallet', 'no session'])
    for (const side of ['long', 'short'])
      test(`desk at ${width}x${height}, ${signer === 'owner_wallet' ? 'orders signed by the wallet' : 'no trading session'}: one press on the chart's ${side === 'long' ? 'Buy' : 'Short'} opens the order ticket over Trade, whole`, async ({
        page,
      }) => {
        await openDesk(page, width, height, () =>
          signer === 'owner_wallet'
            ? page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
                const r = route.request();
                const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
                if (!answer) return route.fallback();
                return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
              })
            : Promise.resolve(),
        );
        const layouts = page.getByRole('navigation', { name: 'Layouts' });
        await expect(layouts.getByRole('button', { name: 'Trade', exact: true })).toHaveAttribute('aria-current', 'true');
        // Before the press: no ticket on the first screen, as S01 has none.
        await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(0);
        const key = page.getByTestId(`perps-chart-${side}`);
        await expect(key).toBeInViewport();
        await key.click();
        const card = page.getByTestId('perps-floating-ticket');
        await expect(card).toBeVisible();
        const ticket = card.getByTestId('perps-ticket');
        const venue = ticket.getByTestId('venue-ticket');
        const Side = side === 'long' ? 'Long' : 'Short';
        await expect(venue.locator('[data-lit-part="sides"] button[aria-pressed="true"]')).toHaveText(Side);
        const keys = [
          venue.getByRole('button', { name: 'Long', exact: true }),
          venue.getByRole('button', { name: 'Short', exact: true }),
          venue.getByRole('textbox', { name: /^Size/ }),
          venue.getByRole('textbox', { name: 'Price', exact: true }),
          signer === 'owner_wallet'
            ? venue.getByRole('button', { name: `Review ${side}`, exact: true })
            : ticket.getByTestId('venue-session').getByRole('button', { name: 'Start trading session', exact: true }),
        ];
        for (const one of keys) await expect(one).toBeVisible();
        const fit = await card.evaluate((el) => {
          const c = el.getBoundingClientRect();
          return {
            scrolled: [document.scrollingElement.scrollTop, ...[...el.querySelectorAll('.pdt-fields')].map((f) => f.scrollTop)],
            card: { top: c.top, bottom: c.bottom, left: c.left, right: c.right },
          };
        });
        // Opened whole: neither the page nor the ticket's fields scrolled to reach a key.
        expect(
          fit.scrolled.every((top) => top === 0),
          JSON.stringify(fit),
        ).toBe(true);
        for (const one of keys) {
          const box = await one.boundingBox();
          const name = await one.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent.trim());
          const seen = JSON.stringify({ name, box, fit, window: { width, height } });
          expect(box.y, seen).toBeGreaterThanOrEqual(Math.max(fit.card.top, 0) - 0.5);
          expect(box.y + box.height, seen).toBeLessThanOrEqual(Math.min(fit.card.bottom, height) + 0.5);
          expect(box.x, seen).toBeGreaterThanOrEqual(Math.max(fit.card.left, 0) - 0.5);
          expect(box.x + box.width, seen).toBeLessThanOrEqual(Math.min(fit.card.right, width) + 0.5);
          // What is drawn at its centre is the key itself: nothing covers it.
          const own = await one.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
            return !!hit && (el === hit || el.contains(hit));
          });
          expect(own, seen).toBe(true);
        }
      });
