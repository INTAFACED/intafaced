import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const SEEN = ['Price', 'Take profit (optional)', 'Stop loss (optional)', 'Reduce-only', 'Review long'];

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test(`desk at ${width}x${height}: a Limit order ticket shows Price, Take profit, Stop loss and Reduce-only with Review long, nothing scrolled inside it`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    if (width < 1024) await showPart(page, 'Order');
    const ticket = page.locator('[data-testid="perps-ticket"]').filter({ visible: true }).first();
    await expect(ticket).toBeVisible();
    if (width < 1024) {
      await ticket.getByRole('combobox', { name: 'Order type', exact: true }).click();
      await page.getByRole('option', { name: 'Limit', exact: true }).click();
    } else await ticket.getByTestId('venue-order-types').getByRole('button', { name: 'Limit', exact: true }).click();
    await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
    await ticket.evaluate((panel) => {
      for (const box of [document.scrollingElement, panel, ...panel.querySelectorAll('*')]) if (box.scrollTop) box.scrollTop = 0;
      return new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
    });

    const seen = await ticket.evaluate((panel, names) => {
      const fields = panel.querySelector('.pdt-fields');
      const box = fields.getBoundingClientRect();
      const find = (name) =>
        name === 'Review long'
          ? [...panel.querySelectorAll('button')].find((b) => b.textContent.trim() === name)
          : name === 'Reduce-only'
            ? [...panel.querySelectorAll('label, [role="checkbox"], button')].find((b) => b.textContent.trim() === name)
            : (panel.querySelector(`input[aria-label="${name}"]`) ??
              [...panel.querySelectorAll('label')].find((l) => l.textContent.trim() === name)?.control);
      return {
        scrolled: [document.scrollingElement.scrollTop, ...[...panel.querySelectorAll('*')].map((el) => el.scrollTop)].filter(Boolean),
        fields: { top: Math.round(box.top), bottom: Math.round(box.bottom), content: fields.scrollHeight },
        window: innerHeight,
        keys: names.map((name) => {
          const el = find(name);
          if (!el) return { name, whole: false, missing: true };
          const r = el.getBoundingClientRect();
          const inField = fields.contains(el);
          const hit = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2);
          const inside =
            r.height > 0 &&
            r.top >= -0.5 &&
            r.bottom <= innerHeight + 0.5 &&
            (!inField || (r.top >= box.top - 0.5 && r.bottom <= box.bottom + 0.5));
          const own = !!hit && (el === hit || el.contains(hit) || hit.contains(el) || el.closest('label')?.contains(hit));
          return { name, whole: inside && own, top: Math.round(r.top), bottom: Math.round(r.bottom) };
        }),
      };
    }, SEEN);
    expect(seen.scrolled, `nothing scrolled: ${JSON.stringify(seen)}`).toEqual([]);
    for (const key of seen.keys)
      expect(key.whole, `${key.name} in view and pressable without scrolling: ${JSON.stringify(seen)}`).toBe(true);
  });
