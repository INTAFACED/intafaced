import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13112: on a phone every ticket and position control answers a press 44px tall around it, drawn at the size it was.
// Issue 12942: the ticket and the positions are each a part of the desk of their own; a control is checked where it lies
// between the desk's head and the Long and Short bar at the foot, which cover what passes under them.
test('desk at 390x844: every ticket and position control a finger uses answers a press 44px tall around it, the look unchanged', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  const misses = (selector) =>
    page.evaluate((selector) => {
      const reach = 44 / 2 - 1;
      const head = document.querySelector('.pd-head')?.getBoundingClientRect().bottom ?? 0;
      const foot = document.querySelector('[data-testid="venue-phone-bar"]')?.getBoundingClientRect().top ?? innerHeight;
      const controls = [...document.querySelectorAll(selector)].filter((el) => {
        const b = el.getBoundingClientRect();
        return b.height > 0 && b.width > 0 && b.top >= head + reach && b.bottom <= Math.min(innerHeight, foot) - reach;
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
      return { checked: controls.length, out };
    }, selector);

  await showPart(page, 'Order');
  const ticket = await misses(
    '[data-testid="perps-ticket"] :is(button, [role="tab"], [role="radio"]):not(:disabled), [data-testid="perps-ticket"] label.lt-field',
  );
  expect(ticket.checked).toBeGreaterThan(3);
  expect(ticket.out).toEqual([]);

  await showPart(page, 'Positions');
  const positions = await misses('.pd-blotter :is(button, [role="tab"]):not(:disabled)');
  expect(positions.checked).toBeGreaterThan(2);
  expect(positions.out).toEqual([]);
});
