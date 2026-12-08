import { routeDeskSettings, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

// The drawing menu lists each drawing as one short row, its whole name beside its hide, lock and delete keys; the selected
// one alone opens its details, its times in the zone the chart's own axis reads.
test('desk at 1440x900: each drawing is one short row with its keys, and its time is the chart’s', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Makassar' });
  const page = await context.newPage();
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await routeDeskSettings(page);
  await page.goto('/trade/futures');
  await connectDemoWallet(page, { signedIn: true });
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const chart = page.getByTestId('perps-chart');
  const plot = chart.getByTestId('pc-host');
  await expect(plot.locator('canvas').first()).toBeAttached();
  await chart.getByTestId('perps-chart-drawings').click();
  const tools = chart.getByTestId('perps-drawing-tools');
  const rows = tools.locator('[data-drawing-id]');
  const box = await plot.boundingBox();
  const menuEnd = () => tools.evaluate((el) => Math.round(el.closest('.lo-drawing-menu').getBoundingClientRect().right));
  const end = await menuEnd();
  const place = async (group, tool, points) => {
    const head = tools.getByRole('button', { name: group, exact: true });
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    await tools.getByRole('button', { name: tool, exact: true }).click();
    const count = await rows.count();
    for (const [fx, fy] of points) await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await expect(rows).toHaveCount(count + 1);
  };
  await place('Lines', 'Parallel channel', [
    [0.1, 0.3],
    [0.3, 0.4],
    [0.2, 0.6],
  ]);
  await place('Advanced', 'Short position', [
    [0.35, 0.4],
    [0.4, 0.3],
    [0.45, 0.6],
  ]);
  await place('Lines', 'Horizontal line', [[0.25, 0.5]]);

  // The menu widened over the chart: the panel after it is covered no further than before.
  expect(await menuEnd()).toBe(end);

  // The last one placed is selected: its time is in the browser's own zone, as the chart's axis is.
  await expect(rows.first().getByTestId('drawing-points')).toBeVisible();
  await expect(rows.first().getByTestId('drawing-points')).toHaveText(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2} GMT\+8 · /);
  await rows.first().scrollIntoViewIfNeeded();
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/drawings-list-1440.png` });
  await rows
    .first()
    .getByRole('button', { name: /^Horizontal line/ })
    .click();

  const drawn = await rows.evaluateAll((els) =>
    els.map((row) => {
      const name = row.querySelector('.dw-row-name');
      const parts = [...row.querySelectorAll('input, button')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
      return {
        name: name.textContent,
        height: row.getBoundingClientRect().height,
        cut: name.scrollWidth - name.clientWidth,
        parts: parts.length,
        // Left to right, each part starts where the one before it has ended.
        overlaps: parts.filter((r, i) => i > 0 && r.left < parts[i - 1].right - 0.5).length,
      };
    }),
  );
  expect(drawn).toHaveLength(3);
  for (const row of drawn) {
    expect(row, JSON.stringify(row)).toMatchObject({ parts: 5, overlaps: 0, cut: 0 });
    expect(row.height, JSON.stringify(row)).toBeLessThanOrEqual(48);
  }
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/drawings-list-closed-1440.png` });
  await context.close();
});
