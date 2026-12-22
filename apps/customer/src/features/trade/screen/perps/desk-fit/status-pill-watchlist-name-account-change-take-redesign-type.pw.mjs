import { expect, test } from '@playwright/test';
import { openTradeDesk, routeDayTicker, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

async function statusPill(page) {
  const pill = page.getByTestId('perps-recent-orders').locator("td[data-cell='status'] > bdi").first();
  await expect.soft(pill).toBeVisible();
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

test("desk at 1710x985: a recent order's status is the redesign's outlined pill, 26px tall, corners 4, 13px words", async ({ page }) => {
  await openTradeDesk(page, 1710, 985, () => routeDayTicker(page));
  const pill = await statusPill(page);
  expect.soft(pill.height, JSON.stringify(pill)).toBeCloseTo(26, 0);
  expect.soft(pill.radius, JSON.stringify(pill)).toBeCloseTo(4, 0);
  expect.soft(pill.fontSize, JSON.stringify(pill)).toBeCloseTo(13, 0);
  expect.soft(pill.paddingStart, JSON.stringify(pill)).toBeCloseTo(6, 0);
  expect.soft(pill.borderWidth, JSON.stringify(pill)).toBe(1);
  expect.soft(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect.soft(pill.cut, JSON.stringify(pill)).toBe(false);
});

test("desk at 1710x985: the watchlist's market is 13px medium, the account's change line 13px on 24, 9 under the value", async ({ page }) => {
  await openTradeDesk(page, 1710, 985, () => routeDayTicker(page));
  const name = page.locator('.pdm-table .lt-market-full').first();
  await expect.soft(name).toBeVisible();
  const market = await name.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontSize: parseFloat(cs.fontSize), fontWeight: Number(cs.fontWeight) };
  });
  expect.soft(market.fontSize, JSON.stringify(market)).toBeCloseTo(13, 0);
  expect.soft(market.fontWeight, JSON.stringify(market)).toBe(500);

  const change = page.locator('.account-change').first();
  await expect.soft(change).toBeVisible();
  const line = await change.evaluate((el) => {
    const cs = getComputedStyle(el);
    const value = document.querySelector('.account-balance');
    return {
      fontSize: parseFloat(cs.fontSize),
      lineHeight: parseFloat(cs.lineHeight),
      gap: el.getBoundingClientRect().top - value.getBoundingClientRect().bottom,
    };
  });
  expect.soft(line.fontSize, JSON.stringify(line)).toBeCloseTo(13, 0);
  expect.soft(line.lineHeight, JSON.stringify(line)).toBeCloseTo(24, 0);
  expect.soft(Math.abs(line.gap - 9), JSON.stringify(line)).toBeLessThanOrEqual(0.5);
});

test("desk at 1440x900: in the narrow column a recent order's status keeps the pill's shape and is not cut", async ({ page }) => {
  await openTradeDesk(page, 1440, 900, () => routeDayTicker(page));
  const pill = await statusPill(page);
  expect.soft(pill.radius, JSON.stringify(pill)).toBeCloseTo(4, 0);
  expect.soft(pill.paddingStart, JSON.stringify(pill)).toBeCloseTo(6, 0);
  expect.soft(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect.soft(pill.cut, JSON.stringify(pill)).toBe(false);
});
