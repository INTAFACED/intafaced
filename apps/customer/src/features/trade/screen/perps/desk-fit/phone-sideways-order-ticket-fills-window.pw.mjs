import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

// Issue 13375: the order ticket over the desk runs from under the desk's head to the window's foot, and keeps room for the
// app's dock only where the dock is drawn. A phone held sideways (844 wide) draws none. Size, price and Review are reached
// in it, and on the desk's own Order part.
for (const [width, height] of [
  [844, 390],
  [390, 844],
])
  test(`desk at ${width}x${height}: the order ticket uses the window's height, and size, price and Review are reached`, async ({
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
    const ticket = page.getByTestId('perps-ticket');
    const reach = async () => {
      for (const part of [
        ticket.getByRole('textbox', { name: /^Size/ }),
        ticket.getByRole('textbox', { name: 'Price', exact: true }),
        ticket.getByRole('button', { name: 'Review long', exact: true }),
      ]) {
        await part.scrollIntoViewIfNeeded();
        await expect(part).toBeInViewport({ ratio: 0.95 });
        // A press lands on it: nothing covers it.
        await part.click({ trial: true });
      }
    };

    await page.getByTestId('perps-chart-long').click();
    await reach();

    // A layout with no Order panel: the ticket opens over the desk.
    await showPart(page, 'Order');
    await ticket.getByRole('button', { name: 'Panel menu' }).click();
    await page.getByTestId('perps-ticket-remove').click();
    await page.getByTestId('perps-chart-long').click();
    const card = page.getByTestId('perps-floating-ticket');
    await expect(card).toBeVisible();
    const at = await card.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const dock = document.querySelector('.mobile-doors').getBoundingClientRect();
      return {
        top: box.top - document.querySelector('.pd-head').getBoundingClientRect().bottom,
        foot: (dock.height > 0 ? dock.top : innerHeight) - box.bottom,
      };
    });
    expect(at.foot, 'down to the dock, or the window’s edge').toBeGreaterThanOrEqual(0);
    expect(at.foot).toBeLessThanOrEqual(16);
    expect(at.top, 'under the desk’s head').toBeGreaterThanOrEqual(0);
    expect(at.top).toBeLessThanOrEqual(16);
    await reach();
  });
