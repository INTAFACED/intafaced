import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { demoAnswer, DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

/** No open position: the list then says so once, under its exits. */
const holdNothing = (page) =>
  page.route(/\/api\/v1\/venue\/positions(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    return route.fulfill({ json: { ...answer.json, value: [] } });
  });

// Catches: the ticket cutting its Order type list off at the start edge, so no name can be read (#16476); types, lint and the old test never measured the list against the ticket that clips it.
for (const [layout, path] of [
  ['Trade', '/trade/futures?layout=trade'],
  ['Summit', '/trade/futures'],
])
  test(`desk at 1440x900, ${layout} layout, no position: the Order type list shows every option whole`, async ({ page }) => {
    await openDesk(page, 1440, 900, () => holdNothing(page), path);
    const types = page.getByTestId('perps-ticket').getByTestId('venue-order-types');
    await types.getByRole('combobox', { name: 'Order type', exact: true }).click();
    const list = types.getByRole('listbox');
    await expect(list.getByRole('option', { name: 'Stop market', exact: true })).toHaveAccessibleDescription('No BTC-PERP position');
    await expect(list.getByText('No BTC-PERP position', { exact: true })).toHaveCount(1);
    const seen = await list.evaluate((box) => {
      const clips = [];
      for (let el = box; el; el = el.parentElement)
        if (el === box || getComputedStyle(el).overflow !== 'visible') clips.push(el.getBoundingClientRect());
      return {
        scrolls: box.scrollHeight > box.clientHeight + 0.5 || box.scrollWidth > box.clientWidth + 0.5,
        options: [...box.querySelectorAll('[role="option"]')].map((o) => {
          const range = document.createRange();
          range.selectNodeContents(o);
          const whole = [...range.getClientRects()].every((b) =>
            clips.every((c) => b.top >= c.top - 0.5 && b.bottom <= c.bottom + 0.5 && b.left >= c.left - 0.5 && b.right <= c.right + 0.5),
          );
          return { text: o.textContent, whole };
        }),
      };
    });
    expect(seen.options.length, 'the list has its options').toBeGreaterThanOrEqual(6);
    expect(seen.scrolls, 'the list scrolls inside itself').toBe(false);
    expect(
      seen.options.filter((o) => !o.whole).map((o) => o.text),
      'names cut off',
    ).toEqual([]);
  });
