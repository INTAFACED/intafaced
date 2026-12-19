import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

test('desk at 1710x985: search key, head table key, interval keys and scanner headlines keep one size each, and react by their fill alone', async ({
  page,
}) => {
  await openOwnDesk(page, 1710, 985);
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });

  const searchKeys = page.locator('[data-testid="perps-market-search-open"]');
  await expect(searchKeys.first()).toBeVisible();
  expect(await searchKeys.count()).toBeGreaterThanOrEqual(3);
  const searchBox = await searchKeys.first().evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return { w: Math.round(r.width), h: Math.round(r.height), rad: s.borderTopLeftRadius };
  });
  const { control, corner } = await deskRoles(page);
  expect(searchBox).toEqual({ w: control, h: control, rad: `${corner}px` });
  const readPaint = (loc) =>
    loc.evaluate((el) => {
      const s = getComputedStyle(el);
      return { color: s.color, bg: s.backgroundImage };
    });
  await page.mouse.move(1, 1);
  const sRest = await readPaint(searchKeys.first());
  await searchKeys.first().hover({ force: true });
  const sHover = await readPaint(searchKeys.first());
  await page.mouse.down();
  const sHeld = await readPaint(searchKeys.first());
  await page.mouse.move(1, 1);
  await page.mouse.up();
  expect(sHover.color).toBe(sRest.color);
  expect(sHover.bg).not.toBe(sRest.bg);
  expect(sHeld.color).toBe(sRest.color);
  expect(sHeld.bg).not.toBe(sRest.bg);

  const tk = page.locator('.pd .pd-panel-head .lt-table-key').first();
  await expect(tk).toBeVisible();
  await page.mouse.move(1, 1);
  const tkRest = await readPaint(tk);
  await tk.hover({ force: true });
  const tkHover = await readPaint(tk);
  await page.mouse.down();
  const tkHeld = await readPaint(tk);
  await page.mouse.move(1, 1);
  await page.mouse.up();
  await page.keyboard.press('Escape');
  expect(tkHover.color).toBe(tkRest.color);
  expect(tkHover.bg).not.toBe(tkRest.bg);
  expect(tkHeld.color).toBe(tkRest.color);
  expect(tkHeld.bg).not.toBe(tkRest.bg);

  const intervalWidths = await page
    .locator('.chart-footer .interval-btn')
    .evaluateAll((els) =>
      els
        .filter((el) => el.getBoundingClientRect().width >= 4)
        .map((el) => ({ id: el.dataset.testid, w: Math.round(el.getBoundingClientRect().width) })),
    );
  expect(intervalWidths.length).toBeGreaterThanOrEqual(2);
  for (const item of intervalWidths) expect(item.w, item.id).toBeGreaterThanOrEqual(control);

  await page.getByTestId('perps-layout-add').click();
  await page.getByTestId('perps-preset-scanner').click();
  const links = page.getByTestId('perps-asset-headlines').locator('.news-link');
  await expect(links).toHaveCount(3);
  const heights = await links.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)));
  expect(new Set(heights).size, 'every headline takes the same two lines').toBe(1);
});
