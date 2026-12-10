// The redesign's account, watchlist and recent orders picture (S21), in a production build on the demo world (perps-fit.playwright.config.mjs) at 1710x985: a recent order's
// status is an outlined pill 26px tall with corners of 4 and 13px words 6px in from its outline, with no fill; the
// watchlist's market is 13px bold; the account's change line is 13px on a 24px line straight under the value. At a
// 1440 window's narrow column the pill keeps its shape and the market its 12px, with the table's smaller words, and
// no status is cut.
import { expect, test } from '@playwright/test';
import { openDesk, routeDayTicker, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** The first recent order's status pill: its box and how it is drawn. */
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

test("desk at 1710x985: a recent order's status is the redesign's outlined pill, 26px tall, corners 4, 13px words", async ({ page }) => {
  await openDesk(page, 1710, 985, () => routeDayTicker(page));
  const pill = await statusPill(page);
  expect(pill.height, JSON.stringify(pill)).toBeCloseTo(26, 0);
  expect(pill.radius, JSON.stringify(pill)).toBeCloseTo(4, 0);
  expect(pill.fontSize, JSON.stringify(pill)).toBeCloseTo(13, 0);
  expect(pill.paddingStart, JSON.stringify(pill)).toBeCloseTo(6, 0);
  expect(pill.borderWidth, JSON.stringify(pill)).toBe(1);
  expect(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect(pill.cut, JSON.stringify(pill)).toBe(false);
});

test("desk at 1710x985: the watchlist's market is 13px bold, the account's change line 13px on 24, 9 under the value", async ({ page }) => {
  await openDesk(page, 1710, 985, () => routeDayTicker(page));
  const name = page.locator('.pdm-table .lt-market-full').first();
  await expect(name).toBeVisible();
  const market = await name.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { fontSize: parseFloat(cs.fontSize), fontWeight: Number(cs.fontWeight) };
  });
  expect(market.fontSize, JSON.stringify(market)).toBeCloseTo(13, 0);
  expect(market.fontWeight, JSON.stringify(market)).toBe(700);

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
  expect(line.fontSize, JSON.stringify(line)).toBeCloseTo(13, 0);
  expect(line.lineHeight, JSON.stringify(line)).toBeCloseTo(24, 0);
  // S01 sets the change 9 under the value's 24px line (account-equity-change-take-s01-spacing), not flush against it.
  expect(Math.abs(line.gap - 9), JSON.stringify(line)).toBeLessThanOrEqual(0.5);
});

test("desk at 1440x900: in the narrow column a recent order's status keeps the pill's shape and is not cut", async ({ page }) => {
  await openDesk(page, 1440, 900, () => routeDayTicker(page));
  const pill = await statusPill(page);
  expect(pill.radius, JSON.stringify(pill)).toBeCloseTo(4, 0);
  expect(pill.paddingStart, JSON.stringify(pill)).toBeCloseTo(6, 0);
  expect(pill.background, JSON.stringify(pill)).toBe('rgba(0, 0, 0, 0)');
  expect(pill.cut, JSON.stringify(pill)).toBe(false);
});
