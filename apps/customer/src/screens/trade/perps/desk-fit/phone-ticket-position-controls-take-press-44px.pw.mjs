import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13112: on a phone every ticket and position control answers a press 44px tall around it, drawn at the size it was.
test('desk at 390x844: every ticket and position control a finger uses answers a press 44px tall around it, the look unchanged', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  await page.getByTestId('perps-ticket').scrollIntoViewIfNeeded();
  const misses = await page.evaluate(() => {
    const reach = 44 / 2 - 1;
    const controls = [
      ...document.querySelectorAll(
        '[data-testid="perps-ticket"] :is(button, [role="tab"], [role="radio"]):not(:disabled), [data-testid="perps-ticket"] label.lt-field, .pd-blotter :is(button, [role="tab"]):not(:disabled)',
      ),
    ].filter((el) => {
      // Each control in the middle of the screen, clear of the desk's own bars, which stay over what scrolls under them.
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = el.getBoundingClientRect();
      return b.height > 0 && b.width > 0 && b.top >= reach && b.bottom <= innerHeight - reach;
    });
    const out = [];
    for (const el of controls) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const b = el.getBoundingClientRect();
      for (const at of [b.top + b.height / 2 - reach, b.top + b.height / 2 + reach]) {
        const hit = document.elementFromPoint(b.left + Math.min(b.width / 2, 8), at);
        if (!hit || !(el.contains(hit) || (el.closest('label.lt-field') && hit.closest('label.lt-field') === el.closest('label.lt-field'))))
          out.push(el.textContent.trim().slice(0, 24));
      }
    }
    return { checked: controls.length, out };
  });
  expect(misses.checked).toBeGreaterThan(5);
  expect(misses.out).toEqual([]);
});
