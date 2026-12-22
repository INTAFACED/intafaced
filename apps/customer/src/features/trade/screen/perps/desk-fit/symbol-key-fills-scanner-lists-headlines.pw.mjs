import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const LOOK = {
  fill: ['background-color', 'background-image'],
  text: ['color', 'fill'],
  edge: ['border-top-color', 'border-bottom-color', 'border-top-width', 'border-bottom-width', 'box-shadow', 'outline-style'],
  weight: ['font-weight'],
  underline: ['text-decoration-line'],
  shape: ['opacity', 'transform', 'scale'],
};
const looks = (locator) =>
  locator.evaluate(
    (el, groups) =>
      Object.fromEntries(
        Object.entries(groups).map(([g, props]) => [g, props.map((p) => getComputedStyle(el).getPropertyValue(p)).join('|')]),
      ),
    LOOK,
  );
const changed = (a, b) => Object.keys(LOOK).filter((g) => a[g] !== b[g]);

test('desk at 1710x985: the chart symbol key changes its fill alone under the pointer and while pressed (issue 14408)', async ({
  page,
}) => {
  await openDesk(page, 1710, 985);
  const key = page.getByTestId('perps-chart').locator('.chart-header .chart-symbol').first();
  await expect(key).toBeVisible();
  await page.mouse.move(1, 1);
  const rest = await looks(key);
  await key.hover();
  expect(changed(rest, await looks(key))).toEqual(['fill']);
  await page.mouse.down();
  expect(changed(rest, await looks(key))).toEqual(['fill']);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await page.mouse.move(1, 1);
  await key.focus();
  expect(changed(rest, await looks(key))).toEqual(['fill']);
});

test("desk at 1710x985: the scanner layout lists the asset panel's headlines, each a link (issue 14408)", async ({ page }) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').click();
  const headlines = page.getByTestId('perps-asset-headlines');
  await expect(headlines).toBeVisible();
  const links = headlines.locator('.news-link');
  await expect(links.first()).toBeVisible();
  expect(await links.count()).toBeGreaterThan(1);
  await expect(links.first()).toContainText('TEST headline 1 naming');
  await expect(links.first()).toHaveAttribute('href', /^https:\/\/example\.com\/test-feed\//);
  await expect(links.first()).toHaveAttribute('target', '_blank');
  await expect(headlines.locator('.news-source').first()).toHaveText('TEST feed');
});
