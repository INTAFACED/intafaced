import { routeDayTicker, node, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 1440x900: a narrow chart panel keeps its market and last price at every width and leaves out whole what does not fit', async ({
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

  await expect(chart.getByTestId('venue-test')).toHaveCount(0);

  const widths = [354];
  for (let width = 258; width <= 720; width += 6) widths.push(width);
  const seen = await chart.evaluate(async (panel, all) => {
    const laidOut = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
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
    const heads = [];
    for (const width of all) {
      panel.style.inlineSize = `${width}px`;
      await laidOut();
      heads.push({
        width,
        name: part('.chart-symbol'),
        price: part('.chart-price'),
        change: part('.chart-change'),
        interval: part('.chart-head-interval'),
        menu: part('.chart-tools > :last-child'),
      });
    }
    return heads;
  }, widths);

  const shownAt = (head) => ['name', 'price', 'interval', 'change', 'menu'].filter((id) => head[id].shown);
  for (const head of seen) {
    const at = `at ${head.width}px: ${JSON.stringify(head)}`;
    const drawn = shownAt(head);
    for (const id of drawn) expect(head[id].whole, `${id} is cut ${at}`).toBe(true);
    for (const [i, id] of drawn.slice(1).entries())
      expect(head[drawn[i]].right, `${drawn[i]} runs into ${id} ${at}`).toBeLessThanOrEqual(head[id].left + 0.5);
    const figures = drawn.filter((id) => ['price', 'interval', 'change'].includes(id));
    for (const [i, id] of figures.slice(1).entries())
      expect(head[id].left - head[figures[i]].right, `${id} touches ${figures[i]} ${at}`).toBeGreaterThanOrEqual(6);
    expect(drawn, `the market, its price and the menu stay ${at}`).toEqual(expect.arrayContaining(['name', 'price', 'menu']));
  }
  expect(shownAt(seen[0])).toEqual(['name', 'price', 'interval', 'menu']);
  expect(shownAt(seen.at(-1))).toEqual(['name', 'price', 'interval', 'change', 'menu']);
  const changeShown = seen.slice(1).map((head) => head.change.shown);
  expect(changeShown.lastIndexOf(false), 'the repeated change is left out once, never back in a narrower panel').toBeLessThan(
    changeShown.indexOf(true),
  );
});
