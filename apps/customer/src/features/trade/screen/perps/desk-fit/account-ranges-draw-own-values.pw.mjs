import { expect, test } from '@playwright/test';
import { DEMO_NOW } from '../../../../../../tests/demo-world/index.mjs';
import { openOwnDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const iso = (ms) => new Date(ms).toISOString();
const today = Math.floor(DEMO_NOW / DAY_MS) * DAY_MS;
const FIRST_DAY = Date.UTC(2025, 11, 15);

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

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const stampAt = (iso) => {
  const at = new Date(iso);
  const clock = iso.slice(11, 16);
  const days = Math.round((Date.parse(iso.slice(0, 10)) - Date.parse(new Date(DEMO_NOW).toISOString().slice(0, 10))) / 86_400_000);
  if (days === 0) return `Today, ${clock}`;
  if (days === -1) return `Yesterday, ${clock}`;
  const year = at.getUTCFullYear() === new Date(DEMO_NOW).getUTCFullYear() ? '' : ` ${at.getUTCFullYear()}`;
  return `${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]}${year}, ${clock}`;
};
const said = (point) =>
  `${Number(point.value).toLocaleString('en-US', { minimumFractionDigits: 2 })} USDC at ${stampAt(new Date(point.at).toISOString())}`;
const from = (day) => HISTORY.all.find((p) => Date.parse(p.at) >= day);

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
  await openOwnDesk(page, 1440, 900, () => routeAccountHistory(page));
  const panel = page.getByTestId('perps-account');
  const ranges = panel.getByRole('group', { name: 'Account value range' });
  await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');

  await expect(ranges.getByRole('button')).toHaveText(OFFERED.map((r) => r.key));
  await expect(ranges.getByRole('button', { name: 'One year', exact: true })).toHaveCount(0);

  const readout = panel.locator('.lt-timeline-readout');
  for (const range of OFFERED) {
    await ranges.getByRole('button', { name: range.name, exact: true }).click();
    await expect(ranges.getByRole('button', { name: range.name, exact: true })).toHaveAttribute('aria-pressed', 'true');
    if (!range.first) {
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
