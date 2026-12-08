import { routeDayTicker, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The chart's head in a narrow panel (issue 13364): the market's name is never printed over the price. A part with no room
// is left out whole, the change first, then the price; the TEST mark and every key stay.
test('desk at 1440x900: a narrow chart panel keeps the market name clear of the price and leaves out whole what does not fit', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDayTicker(page);
  await page.goto('/trade/futures');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
  const chart = page.getByTestId('perps-chart');
  await expect(chart.getByTestId('perps-chart-change')).toContainText('24h');

  // From the narrowest panel that holds its keys, up past the width where every figure fits. 354 and 474 are the two widths
  // the issue saw: a ladder beside the chart at 1440 and at 1920.
  const widths = [354, 474];
  for (let width = 258; width <= 720; width += 6) widths.push(width);
  /** The head's parts at each width: how much of each is drawn inside every box that clips it. */
  const seen = await chart.evaluate((panel, all) => {
    const part = (selector) => {
      const el = panel.querySelector(`.chart-header ${selector}`);
      const r = el.getBoundingClientRect();
      let { left, right, top, bottom } = r;
      for (let up = el.parentElement; up !== panel.parentElement; up = up.parentElement) {
        if (getComputedStyle(up).overflowX === 'visible') continue;
        const c = up.getBoundingClientRect();
        [left, right] = [Math.max(left, c.left), Math.min(right, c.right)];
        [top, bottom] = [Math.max(top, c.top), Math.min(bottom, c.bottom)];
      }
      const shown = right - left > 0.5 && bottom - top > 0.5;
      const whole = right - left > r.width - 1 && bottom - top > r.height - 1 && el.scrollWidth <= el.clientWidth + 1;
      return { left, right, shown, whole };
    };
    return all.map((width) => {
      panel.style.inlineSize = `${width}px`;
      return {
        width,
        name: part('.chart-symbol'),
        price: part('.chart-price'),
        change: part('.chart-change'),
        test: part('[data-testid="venue-test"]'),
        menu: part('.chart-tools > :last-child'),
      };
    });
  }, widths);

  const shownAt = (head) => ['name', 'price', 'change', 'test', 'menu'].filter((id) => head[id].shown);
  for (const head of seen) {
    const at = `at ${head.width}px: ${JSON.stringify(head)}`;
    const drawn = shownAt(head);
    for (const id of drawn) expect(head[id].whole, `${id} is cut ${at}`).toBe(true);
    for (const [i, id] of drawn.slice(1).entries())
      expect(head[drawn[i]].right, `${drawn[i]} runs into ${id} ${at}`).toBeLessThanOrEqual(head[id].left + 0.5);
    expect(drawn, `the TEST mark and the panel's menu stay ${at}`).toEqual(expect.arrayContaining(['test', 'menu']));
  }
  expect(shownAt(seen[0])).toEqual(['name', 'test', 'menu']);
  expect(shownAt(seen[1])).toEqual(['name', 'price', 'test', 'menu']);
  expect(shownAt(seen.at(-1))).toEqual(['name', 'price', 'change', 'test', 'menu']);
});
