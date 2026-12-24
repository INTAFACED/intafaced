import { useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { openTradingDesk, signInWallet } from '../testing/trading-venue.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

const line = (sheet, name) => sheet.locator(`[data-line="${name}"]`);

// Catches: a press on the chart whose review holds another price, size or result than the tag under the pointer said, that sends by itself, or a confirmed target that leaves as a stop or for the whole position; the tag, the review and the order each take their part, and only a drawn chart turns a pointer into a price.
test('desk at 1710x980: what the chart says at a price is what its review opens with, and only Confirm sends it', async ({ page }) => {
  const { venue, review } = await openTradingDesk(page, 1710, 980, '/trade/futures/ETH-PERP');
  const tag = page.getByTestId('pointed-price');
  const plot = await page.locator('.chart-body').first().boundingBox();
  const pointAt = async (down, side, across = 0.45) => {
    await expect(async () => {
      await page.mouse.move(plot.x + plot.width * across, plot.y + plot.height * down + 1);
      await page.mouse.move(plot.x + plot.width * across, plot.y + plot.height * down);
      await expect(tag).toHaveAttribute('data-side', side, { timeout: 1_000 });
      await expect(tag).toBeVisible();
    }).toPass({ timeout: 30_000 });
    return tag.evaluate((el) => ({ price: el.dataset.price, net: el.dataset.net }));
  };
  // What the tag says at the press itself: once a position is gone the chart fits its scale anew, and the same spot is another price a moment later.
  const pressHere = async () => {
    await page.evaluate(() => {
      const note = () => {
        const { price, net } = document.querySelector('[data-testid="pointed-price"]')?.dataset ?? {};
        window.saidAtPress = { price, net };
      };
      window.addEventListener('pointerdown', note, { capture: true, once: true });
    });
    await page.mouse.down();
    await page.mouse.up();
    const said = await page.evaluate(() => window.saidAtPress);
    expect(said.price).toMatch(/\d/);
    return said;
  };

  // A short of 3 ETH: above the market a stop for all of it, below the market a target.
  const exit = page.getByTestId('exit-line-review');
  await pointAt(0.3, 'sell');
  const stop = await pressHere();
  expect(stop.net).toMatch(/\d/);
  await expect(line(exit, 'to')).toHaveAttribute('data-value', stop.price);
  await expect(line(exit, 'result')).toHaveAttribute('data-value', stop.net);
  await page.keyboard.press('Escape');
  await expect(exit).toHaveCount(0);

  const target = await pointAt(0.85, 'buy');
  await tag.getByRole('button', { name: 'Take half' }).click();
  await expect(line(exit, 'to')).toHaveAttribute('data-value', target.price);
  await expect(line(exit, 'size')).toContainText('1.5 ETH');
  expect(Number(await line(exit, 'result').getAttribute('data-value'))).toBeCloseTo(Number(target.net) / 2, 6);
  expect(venue.sent).toEqual([]);
  await exit.getByRole('button', { name: 'Confirm target' }).click();
  await signInWallet(page, venue, async () => (await page.getByTestId('exit-line-target').count()) > 0);
  expect(venue.sent).toHaveLength(1);
  expect(venue.sent[0]).toMatchObject({ role: 'take_profit', side: 'buy', quantity: '1.5', triggerPrice: target.price });

  // Beside the labels of a target both keys stay, on whichever side of the pointer, and cover none of them.
  venue.orders = venue.orders.map((order) => (order.trigger ? { ...order, amount: '1', remaining: '1' } : order));
  await expect(async () => {
    await pointAt(0.87, 'buy', 0.3);
    await expect(tag.getByRole('button', { name: 'Take half' })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const label = await page.getByTestId('exit-line-target').boundingBox();
  for (const across of [0.42, 0.5, 0.58]) {
    await pointAt(0.87, 'buy', across);
    await expect(tag.getByRole('button', { name: 'Take half' })).toBeVisible();
    const box = await tag.boundingBox();
    expect(box.x).toBeGreaterThan(label.x + label.width);
    expect(box.x + box.width).toBeLessThan(plot.x + plot.width - 80);
  }

  // With nothing held, the same press is the stop of a new trade that loses no more than the amount at risk.
  venue.positions = venue.positions.filter((held) => held.symbol !== 'ETH-PERP');
  venue.orders = venue.orders.filter((order) => !order.trigger);
  await expect(async () => {
    await pointAt(0.3, 'sell');
    await expect(tag).toContainText('Short, risk 200 USDC', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const wrong = await pressHere();
  await expect(line(review, 'stop_loss')).toHaveAttribute('data-price', wrong.price);
  const lost = Number(await line(review, 'risk-loss').getAttribute('data-loss'));
  expect(lost).toBeGreaterThan(199);
  expect(lost).toBeLessThanOrEqual(200);
  expect(venue.sent).toHaveLength(1);
});
