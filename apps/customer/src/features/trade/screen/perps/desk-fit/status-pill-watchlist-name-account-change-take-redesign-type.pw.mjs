import { expect, test } from '@playwright/test';
import { deskRoles, openOwnDesk, routeDayTicker, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

async function statusPill(page) {
  const pill = page.getByTestId('perps-recent-orders').locator("td[data-cell='status'] > bdi").first();
  await expect(pill).toBeVisible();
  return pill.evaluate((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const cell = el.parentElement.getBoundingClientRect();
    return {
      height: r.height,
      radius: parseFloat(cs.borderTopLeftRadius),
      fontSize: parseFloat(cs.fontSize),
      paddingStart: parseFloat(cs.paddingInlineStart),
      borderWidth: parseFloat(cs.borderTopWidth),
      background: cs.backgroundColor,
      cut: el.scrollWidth > el.clientWidth + 0.5 || r.right > cell.right + 0.5,
    };
  });
}

test("desk at 1710x985: a recent order's status is plain words on the order's own line, whole", async ({ page }) => {
  await openOwnDesk(page, 1710, 985, () => routeDayTicker(page));
  const pill = await statusPill(page);
  const { label, row } = await deskRoles(page);
  expect(pill.height, JSON.stringify(pill)).toBeLessThanOrEqual(row);
  expect(`${pill.fontSize}px`, JSON.stringify(pill)).toBe(label);
  expect(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect(pill.cut, JSON.stringify(pill)).toBe(false);
});

test("desk at 1710x985: the watchlist's market and the account's change line take the desk's label type, the change clear under the value", async ({
  page,
}) => {
  await openOwnDesk(page, 1710, 985, () => routeDayTicker(page));
  const name = page.locator('.pdm-table .lt-market-full').first();
  await expect(name).toBeVisible();
  const market = await name.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontSize: parseFloat(cs.fontSize), fontWeight: Number(cs.fontWeight) };
  });
  const { label, key } = await deskRoles(page);
  expect([`${market.fontSize}px`, `${market.fontWeight}`], JSON.stringify(market)).toEqual([label, key]);

  const change = page.locator('.account-change').first();
  await expect(change).toBeVisible();
  const line = await change.evaluate((el) => {
    const cs = getComputedStyle(el);
    const value = document.querySelector('.account-balance');
    return {
      fontSize: parseFloat(cs.fontSize),
      lineHeight: parseFloat(cs.lineHeight),
      gap: el.getBoundingClientRect().top - value.getBoundingClientRect().bottom,
    };
  });
  expect(`${line.fontSize}px`, JSON.stringify(line)).toBe(label);
  expect(line.gap, JSON.stringify(line)).toBeGreaterThanOrEqual(0);
});

test("desk at 1440x900: in the narrow column a recent order's status is not cut", async ({ page }) => {
  await openOwnDesk(page, 1440, 900, () => routeDayTicker(page));
  const pill = await statusPill(page);
  expect(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect(pill.cut, JSON.stringify(pill)).toBe(false);
});
