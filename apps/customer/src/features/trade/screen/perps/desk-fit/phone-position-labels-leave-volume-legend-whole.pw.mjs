import { connectDeskWallet, node, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();

test('desk at 390x844 on ETH-PERP with a position: no chart-line label covers the Volume legend or its fold key (#15269)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await prepareDemoPage(page, {
    signedIn: true,
    node: node.url,
    refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
  });
  await publishLiveFigures(page);
  await page.goto('/trade/futures/ETH-PERP');
  await connectDeskWallet(page);
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});

  const legend = ['[data-testid="perps-chart-volume"] > .volume-head', '[data-testid="perps-chart-volume-fold"]'];
  const labels = '[data-testid="exit-lines-overlay"] .lt-chart-mark';
  await expect(page.getByTestId('exit-line-entry-actions')).toBeVisible();
  for (const one of legend) await expect(page.locator(one)).toBeVisible();
  const boxes = () =>
    page.evaluate(
      ({ legend, labels }) => {
        const box = (el, id) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { id, left, right, top, bottom };
        };
        return {
          legend: legend.map((id) => box(document.querySelector(id), id)),
          labels: [...document.querySelectorAll(labels)].map((el) => box(el, el.dataset.testid ?? el.textContent)),
        };
      },
      { legend, labels },
    );
  let last = '';
  await expect
    .poll(
      async () => {
        const was = last;
        last = JSON.stringify(await boxes());
        return last === was;
      },
      { intervals: [1500] },
    )
    .toBe(true);
  const drawn = await boxes();
  const covered = drawn.labels.flatMap((a) =>
    drawn.legend
      .filter((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)
      .map((b) => `${a.id} covers ${b.id}`),
  );
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  expect(covered, last).toEqual([]);
});
