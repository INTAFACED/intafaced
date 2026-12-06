import { openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13830: Trade, the layout the desk opens on, sits as the redesign's workspace (S01) on the 24-column grid and the
// window's 24 rows: the account over the markets list in columns 0-6 (rows 0-10 and 10-24), the chart in columns 6-18 the
// whole height, and the recent orders over the positions in columns 18-24 (rows 0-12 and 12-24). The order ticket is no
// panel in the window: an order opens it over the desk. The panels start right under the desk's bar, with no row between.
const S01 = [
  ['perps-account', 0, 0, 6, 10],
  ['perps-markets', 0, 10, 6, 14],
  ['perps-chart', 6, 0, 12, 24],
  ['perps-orders', 18, 0, 6, 12],
  ['perps-blotter', 18, 12, 6, 12],
];
// The desk's gutter between panels is a few pixels; an edge sits within this of the grid's line, as the redesign's
// desk-parity reading allows its panels.
const TOL = 8;

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
])
  test(`desk at ${width}x${height}: Trade's panels sit as the redesign's workspace (S01)`, async ({ page }) => {
    await openDesk(page, width, height);
    await expect(page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name: 'Trade', exact: true })).toHaveAttribute(
      'aria-current',
      'true',
    );
    const bar = await page.getByTestId('perps-bar').boundingBox();
    const frame = await page.getByTestId('perps-frame').boundingBox();
    // Under the bar at once: no notice or strip pushes the panels down.
    expect(Math.abs(frame.y - (bar.y + bar.height)), JSON.stringify({ bar, frame })).toBeLessThanOrEqual(1);
    const rows = Math.min(frame.height, height - frame.y);
    for (const [id, x, y, w, h] of S01) {
      const box = await page.getByTestId(id).boundingBox();
      const want = {
        start: frame.x + (frame.width * x) / 24,
        end: frame.x + (frame.width * (x + w)) / 24,
        top: frame.y + (rows * y) / 24,
        bottom: frame.y + (rows * (y + h)) / 24,
      };
      const got = { start: box.x, end: box.x + box.width, top: box.y, bottom: box.y + box.height };
      const seen = JSON.stringify({ id, want, got, frame, window: { width, height } });
      for (const edge of ['start', 'end', 'top', 'bottom']) expect(Math.abs(got[edge] - want[edge]), `${edge} ${seen}`).toBeLessThanOrEqual(TOL);
    }
    // The order ticket waits below the window; nothing else is in the window.
    const ticket = await page.getByTestId('perps-ticket').boundingBox();
    expect(ticket.y, JSON.stringify(ticket)).toBeGreaterThanOrEqual(height);
    const shown = await page.evaluate(
      (h) =>
        [...document.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')]
          .filter((el) => el.getBoundingClientRect().top < h)
          .map((el) => el.getAttribute('data-testid')),
      height,
    );
    expect(shown.sort()).toEqual(S01.map(([id]) => id).sort());
  });

// On a phone Trade shows one part at a time: its tabs open on the chart, first, and each tab is whole.
test('phone at 390x844: Trade keeps the chart first, and each of its tabs is whole', async ({ page }) => {
  await openDesk(page, 390, 844);
  const tabs = page.getByTestId('perps-phone-tabs').getByRole('button');
  await expect(tabs.first()).toHaveText('Chart');
  await showPart(page, 'Chart');
  await expect(tabs.first()).toHaveAttribute('aria-pressed', 'true');
  const names = await tabs.allInnerTexts();
  expect(names.length).toBeGreaterThan(1);
  for (const name of names) {
    const tab = page.getByTestId('perps-phone-tabs').getByRole('button', { name: name.trim(), exact: true });
    await tab.scrollIntoViewIfNeeded();
    await expect(tab, name).toBeInViewport({ ratio: 1 });
    const cut = await tab.evaluate((el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    expect(cut, name).toBe(false);
  }
});
