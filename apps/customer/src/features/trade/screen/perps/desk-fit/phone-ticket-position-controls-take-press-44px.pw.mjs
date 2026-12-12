import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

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

// Catches: a press box drawn over a switch's knob, which puts its dot outside the pill; no type, lint or other test reads where the knob is drawn.
test('desk at 390x844: "Size from my risk" keeps its dot inside the pill, off and on, and answers a press 44px tall (#15362)', async ({
  page,
}) => {
  await openDesk(page, 390, 844);
  await showPart(page, 'Order');
  const ticket = page.getByTestId('perps-ticket').getByTestId('venue-ticket');
  await ticket.getByRole('button', { name: 'More order options' }).click();
  const risk = ticket.getByRole('switch', { name: 'Size from my risk', exact: true });
  await risk.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const drawn = () =>
    risk.evaluate((el) => {
      const px = (pseudo, name) => Number.parseFloat(getComputedStyle(el, pseudo)[name]);
      const knob = new DOMMatrixReadOnly(getComputedStyle(el, '::after').transform);
      const left = px('::after', 'left') + knob.m41;
      const top = px('::after', 'top') + knob.m42;
      const box = el.getBoundingClientRect();
      const press = [-21, 21].map((y) => el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2 + y)));
      return { left, top, right: left + px('::after', 'width'), bottom: top + px('::after', 'height'), press };
    });
  expect(await drawn()).toEqual({ left: 3, top: 6, right: 15, bottom: 18, press: [true, true] });
  await risk.click();
  await expect(risk).toHaveAttribute('aria-checked', 'true');
  expect(await drawn()).toEqual({ left: 17, top: 6, right: 29, bottom: 18, press: [true, true] });
});
