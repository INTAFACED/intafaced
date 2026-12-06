import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13112: on a phone every ticket and position control answers a press 44px tall around it, drawn at the size it was.
// Issue 12942: the ticket and the positions are each a part of the desk of their own; a control is checked where it lies
// between the desk's head and the Long and Short bar at the foot, which cover what passes under them. Issue 13370: the
// ticket's foot rests on the window's foot and covers what scrolls under it too, so a ticket control it covers at the
// top is checked again scrolled to the window's middle, and every control in the ticket's card is checked.
test('desk at 390x844: every ticket and position control a finger uses answers a press 44px tall around it, the look unchanged', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const misses = (selector) =>
    page.evaluate((selector) => {
      const reach = 44 / 2 - 1;
      const head = document.querySelector('.pd-head')?.getBoundingClientRect().bottom ?? 0;
      const bar = document.querySelector('[data-testid="venue-phone-bar"]')?.getBoundingClientRect().top ?? innerHeight;
      const pinned = [...document.querySelectorAll('[data-testid="perps-ticket"] .xd-ticket-go')].find((el) => el.getClientRects().length);
      const controls = [...document.querySelectorAll(selector)].filter((el) => {
        const b = el.getBoundingClientRect();
        const foot = pinned && !pinned.contains(el) ? Math.min(bar, pinned.getBoundingClientRect().top) : bar;
        // The two points pressed, a reach above and below its middle, both lie clear of what covers the window.
        const middle = b.top + b.height / 2;
        return b.height > 0 && b.width > 0 && middle - reach >= head && middle + reach <= Math.min(innerHeight, foot);
      });
      const out = [];
      for (const el of controls) {
        const b = el.getBoundingClientRect();
        for (const at of [b.top + b.height / 2 - reach, b.top + b.height / 2 + reach]) {
          const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 8), at);
          if (
            !hit ||
            !(el.contains(hit) || (el.closest('label.lt-field') && hit.closest('label.lt-field') === el.closest('label.lt-field')))
          )
            out.push(el.textContent.trim().slice(0, 24));
        }
      }
      return { checked: controls.map((el) => el.textContent.trim().slice(0, 24)), out };
    }, selector);

  await showPart(page, 'Order');
  const inTicket =
    '[data-testid="perps-ticket"] :is(button, [role="tab"], [role="radio"]):not(:disabled), [data-testid="perps-ticket"] label.lt-field';
  const ticket = await misses(inTicket);
  expect(ticket.out).toEqual([]);
  // Every control in the ticket's card, at least four, is checked: at the top, or else scrolled to the window's middle.
  const card = page.getByTestId('perps-ticket').getByTestId('venue-ticket');
  const controls = card.locator(':is(button, [role="tab"], [role="radio"]):not(:disabled), label.lt-field');
  const drawn = await controls.evaluateAll((els) =>
    els.map((el, i) => [i, el.textContent.trim().slice(0, 24), el.getBoundingClientRect().height > 0]).filter(([, , shown]) => shown),
  );
  expect(drawn.length).toBeGreaterThan(3);
  for (const [i, name] of drawn) {
    if (ticket.checked.includes(name)) continue;
    await controls.nth(i).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    const middle = await misses(inTicket);
    expect(middle.checked, `${name} checked in the window's middle`).toContain(name);
    expect(middle.out).toEqual([]);
  }
  await page.evaluate(() => window.scrollTo({ top: 0 }));

  await showPart(page, 'Positions');
  const positions = await misses('.pd-blotter :is(button, [role="tab"]):not(:disabled)');
  expect(positions.checked.length).toBeGreaterThan(2);
  expect(positions.out).toEqual([]);
});
