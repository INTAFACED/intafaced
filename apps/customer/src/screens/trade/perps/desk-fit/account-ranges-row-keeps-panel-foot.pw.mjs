// The redesign's workspace picture (S01, issue 12921) keeps the account panel's ranges (1D, 1W, 1M, ALL) at the panel's
// foot. On the demo world the Trade layout's account panel at 1440x900 carries the flatten hold and a failed read's note
// ("Couldn't read the venue: …"), and before this the ranges row sat under them, past the panel's foot (435 to 477 in a
// panel ending at 416), seen only by scrolling. Now, in a wide room, the row stays whole at the panel's foot, a press on
// it picks its range, and scrolled to its end the row sits in its place over the overview. Checked at 1440x900 and 1710x985.
import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

const placed = (panel) =>
  panel.evaluate((el) => {
    const body = el.querySelector('.pd-panel-body').getBoundingClientRect();
    const row = el.querySelector('.account-timeframes').getBoundingClientRect();
    const key = el.querySelector('.account-timeframes button:last-of-type');
    const k = key.getBoundingClientRect();
    const at = document.elementFromPoint(k.left + k.width / 2, k.top + k.height / 2);
    const overview = el.querySelector('.account-overview').getBoundingClientRect();
    return {
      bodyTop: Math.round(body.top),
      bodyBottom: Math.round(body.bottom),
      rowTop: Math.round(row.top),
      rowBottom: Math.round(row.bottom),
      keyHit: key === at || key.contains(at),
      overviewTop: Math.round(overview.top),
    };
  });

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 1710, height: 985 },
])
  test(`desk at ${width}x${height}: the account panel keeps 1D/1W/1M/ALL whole at its foot, over the notes above it`, async ({ page }) => {
    await openDesk(page, width, height);
    const panel = page.getByTestId('perps-account');
    await expect(panel.getByTestId('perps-account-equity')).toContainText('USDC');
    await expect(panel.getByTestId('venue-read-problem')).toContainText('Couldn’t read the venue');

    const seen = await placed(panel);
    const said = JSON.stringify(seen);
    expect(seen.rowBottom, said).toBeLessThanOrEqual(seen.bodyBottom + 0.5);
    expect(seen.rowTop, said).toBeGreaterThanOrEqual(seen.bodyTop);
    expect(seen.keyHit, said).toBe(true);

    // A press there picks the range, with nothing scrolled first.
    const ranges = panel.getByRole('group', { name: 'Account value range' });
    const last = ranges.getByRole('button').last();
    await last.click();
    await expect(last).toHaveAttribute('aria-pressed', 'true');

    // Scrolled to its end, the row sits in its own place, over the overview.
    await panel.locator('.pd-panel-body').evaluate((b) => (b.scrollTop = b.scrollHeight));
    const end = await placed(panel);
    expect(end.overviewTop, JSON.stringify(end)).toBeGreaterThanOrEqual(end.rowBottom);
    expect(end.keyHit, JSON.stringify(end)).toBe(true);
  });
