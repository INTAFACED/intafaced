import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);

// Catches: a press on the chart whose review holds another price, size or result than the tag under the pointer said, or that sends by itself; the tag and the review each work their figures out, and only a drawn chart turns a pointer into a price.
test('desk at 1710x980: what the chart says at a price is what its review opens with, and nothing is sent', async ({ page }) => {
  const { venue, review } = await openTradingDesk(page, 1710, 980, '/trade/futures/ETH-PERP');
  const tag = page.getByTestId('pointed-price');
  const plot = await page.locator('.chart-body').first().boundingBox();
  const pointAt = async (down, side) => {
    await expect(async () => {
      await page.mouse.move(plot.x + plot.width * 0.45, plot.y + plot.height * down + 1);
      await page.mouse.move(plot.x + plot.width * 0.45, plot.y + plot.height * down);
      await expect(tag).toHaveAttribute('data-side', side, { timeout: 1_000 });
      await expect(tag).toBeVisible();
    }).toPass({ timeout: 30_000 });
    return tag.evaluate((el) => ({ price: el.dataset.price, net: el.dataset.net }));
  };
  const pressHere = async () => {
    await page.mouse.down();
    await page.mouse.up();
  };

  // A short of 3 ETH: above the market a stop for all of it, below the market a target.
  const exit = page.getByTestId('exit-line-review');
  const stop = await pointAt(0.3, 'sell');
  expect(stop.net).toMatch(/\d/);
  await pressHere();
  await expect(line(exit, 'to')).toHaveAttribute('data-value', stop.price);
  await expect(line(exit, 'result')).toHaveAttribute('data-value', stop.net);
  await page.keyboard.press('Escape');
  await expect(exit).toHaveCount(0);

  const target = await pointAt(0.85, 'buy');
  await tag.getByRole('button', { name: 'Take half' }).click();
  await expect(line(exit, 'to')).toHaveAttribute('data-value', target.price);
  await expect(line(exit, 'size')).toContainText('1.5 ETH');
  expect(Number(await line(exit, 'result').getAttribute('data-value'))).toBeCloseTo(Number(target.net) / 2, 6);
  await page.keyboard.press('Escape');
  await expect(exit).toHaveCount(0);

  // With nothing held, the same press is the stop of a new trade that loses no more than the amount at risk.
  venue.positions = venue.positions.filter((held) => held.symbol !== 'ETH-PERP');
  await expect(async () => {
    await pointAt(0.3, 'sell');
    await expect(tag).toContainText('Short, risk 200 USDC', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const wrongAt = await tag.getAttribute('data-price');
  await pressHere();
  await expect(line(review, 'stop_loss')).toHaveAttribute('data-price', wrongAt);
  const lost = Number(await line(review, 'risk-loss').getAttribute('data-loss'));
  expect(lost).toBeGreaterThan(199);
  expect(lost).toBeLessThanOrEqual(200);
  expect(venue.sent).toEqual([]);
});
