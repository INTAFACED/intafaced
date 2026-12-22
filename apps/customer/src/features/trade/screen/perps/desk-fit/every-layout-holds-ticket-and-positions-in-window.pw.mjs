import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const shots = process.env.PERPS_FIT_SHOTS;
const STANDARD = ['Summit', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options'];
const HOLDS_POSITIONS = ['Trade', 'Summit', 'Chart focus', 'Two charts', 'P&L', 'Options'];

async function holdsItsKeys(page, name, { width, height }) {
  const tab = page.getByRole('navigation', { name: 'Layouts' }).getByRole('button', { name, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute('aria-current', 'true');
  const whole = async (testId) => {
    const panel = page.getByTestId(testId).first();
    await expect(panel, `${name} shows ${testId}`).toBeVisible();
    const box = await panel.boundingBox();
    const seen = `${name} ${testId} at ${width}x${height}: ${JSON.stringify(box)}`;
    expect(box.y, seen).toBeGreaterThanOrEqual(0);
    expect(box.x, seen).toBeGreaterThanOrEqual(-0.5);
    expect(box.y + box.height, seen).toBeLessThanOrEqual(height + 0.5);
    expect(box.x + box.width, seen).toBeLessThanOrEqual(width + 0.5);
  };
  await whole('perps-ticket');
  if (HOLDS_POSITIONS.includes(name)) await whole('perps-blotter');
  await expect(page.getByTestId('perps-ticket').first().locator('.xd-ticket-go'), `${name}: the ticket's key`).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight + 1),
    `${name}: nothing waits under the window`,
  ).toBe(true);
  if (shots)
    await page.screenshot({ path: `${shots}/holds-${width}-${name.toLowerCase().replace(/[^a-z]+/g, '-')}.png`, animations: 'disabled' });
}

for (const [width, height] of [
  [1440, 900],
  [1710, 985],
  [2560, 1440],
  [5120, 1440],
]) {
  // Catches: a standard layout whose ticket or positions open under the window, where nobody trading sees them; the grid's types allow a row below.
  test(`desk at ${width}x${height}: every standard layout opens with its ticket and its positions whole in the window`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openDesk(page, width, height);
    for (const name of STANDARD) await holdsItsKeys(page, name, { width, height });
  });

  // Catches: Trade, which only its own address opens, being left out of the check above.
  test(`desk at ${width}x${height}: Trade opens with its ticket and its positions whole in the window`, async ({ page }) => {
    await openDesk(page, width, height, undefined, '/trade/futures?layout=trade');
    await holdsItsKeys(page, 'Trade', { width, height });
  });
}
