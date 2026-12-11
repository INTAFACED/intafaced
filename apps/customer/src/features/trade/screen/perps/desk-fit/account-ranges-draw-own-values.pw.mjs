import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

// The Account panel's ranges used on the desk (intafaced issue 13327): the browser checks measured the panel and never
// pressed a range. Each range that can be picked draws its own part of the venue's account value, read point by point
// from the chart's readout; a range the venue publishes nothing for says so; a range the history can't show truly is not
// offered. The venue's history is answered with TEST values that differ per range.

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const today = Math.floor(DEMO_NOW / DAY_MS) * DAY_MS;
/** The whole history starts 15 December 2025: after a year ago (25 November 2025), so One year can't be shown truly. */
const FIRST_DAY = Date.UTC(2025, 11, 15);

/** The venue's account value per range it publishes: a day of hours, no week, a month of days, and every day since FIRST_DAY. */
const HISTORY = {
  day: Array.from({ length: 24 }, (_, i) => ({
    at: iso(Math.floor(DEMO_NOW / HOUR_MS) * HOUR_MS - (23 - i) * HOUR_MS),
    value: String(1000 + i),
  })),
  week: [],
  month: Array.from({ length: 30 }, (_, i) => ({ at: iso(today - (29 - i) * DAY_MS), value: String(3000 + 10 * i) })),
  all: Array.from({ length: (today - FIRST_DAY) / DAY_MS + 1 }, (_, i) => ({ at: iso(FIRST_DAY + i * DAY_MS), value: String(5000 + i) })),
};

async function routeAccountHistory(page) {
  await page.route(/\/api\/v1\/venue\/account-history\?/, (route) => {
    const range = new URL(route.request().url()).searchParams.get('range');
    if (!(range in HISTORY)) return route.fallback();
    const value = { range, asset: 'USDC-PERP', accountValue: { known: true, value: HISTORY[range] }, pnl: { known: false } };
    return route.fulfill({ json: { venueId: 'test', asOf: iso(DEMO_NOW), test: true, value } });
  });
}

/** A point as the readout says it: the value to two places in USDC, at its time in the desk's day-month-year form, UTC. */
const time = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const said = (point) =>
  `${Number(point.value).toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC at ${time.format(new Date(point.at))}`;
/** The first point of the whole history on or after a day. */
const from = (day) => HISTORY.all.find((p) => Date.parse(p.at) >= day);

/** Each range offered, its name, and the first and last point it draws. */
const OFFERED = [
  { key: '1D', name: 'One day', first: HISTORY.day[0], last: HISTORY.day.at(-1) },
  { key: '1W', name: 'One week', first: null, last: null },
  { key: '1M', name: 'One month', first: HISTORY.month[0], last: HISTORY.month.at(-1) },
  { key: '3M', name: 'Three months', first: from(Date.UTC(2026, 7, 25)), last: HISTORY.all.at(-1) },
  { key: 'YTD', name: 'This year', first: from(Date.UTC(2026, 0, 1)), last: HISTORY.all.at(-1) },
  { key: 'ALL', name: 'All time', first: HISTORY.all[0], last: HISTORY.all.at(-1) },
];

test('desk at 1440x900: each Account range that can be picked draws its own values, and a range with no history says so', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () => routeAccountHistory(page));
  const panel = page.getByTestId('perps-account');
  const ranges = panel.getByRole('group', { name: 'Account value range' });
  await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');

  // The ranges offered, in order; One year is not, as the history starts after a year ago.
  await expect(ranges.getByRole('button')).toHaveText(OFFERED.map((r) => r.key));
  await expect(ranges.getByRole('button', { name: 'One year', exact: true })).toHaveCount(0);

  const readout = panel.locator('.lt-timeline-readout');
  for (const range of OFFERED) {
    await ranges.getByRole('button', { name: range.name, exact: true }).click();
    await expect(ranges.getByRole('button', { name: range.name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (!range.first) {
      // The venue answered with no value for the week: the chart says so, and draws no line.
      await expect(panel.getByRole('figure', { name: `Account value over ${range.name}`, exact: true })).toContainText(
        'The venue publishes no account value for this range.',
      );
      await expect(panel.getByTestId('perps-account-chart')).toHaveCount(0);
      continue;
    }
    await expect(panel.getByRole('img', { name: `Account value over ${range.name}`, exact: true })).toBeVisible();
    const plot = panel.getByRole('group', { name: 'Use the arrow keys to read each point' });
    await plot.focus();
    await page.keyboard.press('Home');
    await expect(readout, `${range.key} first point`).toHaveText(said(range.first));
    await page.keyboard.press('End');
    await expect(readout, `${range.key} last point`).toHaveText(said(range.last));
  }
});
