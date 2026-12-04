import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13097: the desk opens on Trade, and on a 1920x1080 or 1440x900 computer its order ticket is on the first screen,
// with nothing scrolled: the side keys, the size, the price and Review, each whole inside the window, inside the ticket's
// visible body and with nothing over it. A trader who can send an order (here the wallet signs each one, as the venue's
// status says) sees the ticket first in its column; one with no trading session yet sees the key that starts one above
// the side, size and price, Review just under them in the same panel.
for (const [width, height] of [
  [1920, 1080],
  [1440, 900],
])
  for (const signer of ['owner_wallet', 'no session'])
    test(`desk at ${width}x${height}, ${signer === 'owner_wallet' ? 'orders signed by the wallet' : 'no trading session'}: Trade shows the order ticket on the first screen`, async ({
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
      const ticket = page.getByTestId('perps-ticket');
      const venue = ticket.getByTestId('venue-ticket');
      const keys = [
        venue.getByRole('button', { name: 'Long', exact: true }),
        venue.getByRole('button', { name: 'Short', exact: true }),
        venue.getByRole('textbox', { name: /^Size/ }),
        venue.getByRole('textbox', { name: 'Price', exact: true }),
        signer === 'owner_wallet'
          ? venue.getByRole('button', { name: 'Review long', exact: true })
          : ticket.getByTestId('venue-session').getByRole('button', { name: 'Start trading session', exact: true }),
      ];
      for (const key of keys) await expect(key).toBeVisible();
      await expect(page.getByTestId('perps-floating-ticket')).toHaveCount(0);
      const fit = await ticket.evaluate((panel) => {
        const body = panel.querySelector('.pd-panel-body');
        const b = body.getBoundingClientRect();
        return {
          scrolled: [
            document.scrollingElement.scrollTop,
            body.scrollTop,
            ...[...panel.querySelectorAll('.pdt-fields')].map((f) => f.scrollTop),
          ],
          body: { top: b.top, bottom: b.bottom },
        };
      });
      // As the desk opens: neither the page, the ticket's panel nor its fields scrolled.
      expect(
        fit.scrolled.every((top) => top === 0),
        JSON.stringify(fit),
      ).toBe(true);
      for (const key of keys) {
        const box = await key.boundingBox();
        const name = await key.evaluate((el) => el.getAttribute('aria-label') ?? el.textContent.trim());
        const seen = JSON.stringify({ name, box, fit, window: { width, height } });
        expect(box.y, seen).toBeGreaterThanOrEqual(Math.max(fit.body.top, 0) - 0.5);
        expect(box.y + box.height, seen).toBeLessThanOrEqual(Math.min(fit.body.bottom, height) + 0.5);
        expect(box.x + box.width, seen).toBeLessThanOrEqual(width + 0.5);
        // What is drawn at its centre is the key itself: nothing covers it.
        const own = await key.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          return !!hit && (el === hit || el.contains(hit));
        });
        expect(own, seen).toBe(true);
      }
    });
