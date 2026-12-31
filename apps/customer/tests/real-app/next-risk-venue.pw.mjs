// World: book, restart
import { test, expect } from './journey.mjs';
import { START, nextVenue, wallet } from './next-venue.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { venueRecord } from './venue.mjs';
import { venueStatus } from './venue-reads.mjs';
import { doorCalls } from './venue-door.mjs';
import {
  answer,
  fillTicket,
  numbersIn,
  openToTrade,
  positionsShown,
  review,
  send,
  theTrade,
  windowsAway,
  ticketLeverage,
  sizeIn,
} from './next-front.mjs';

const run = nextVenue('risk');
const wait = { timeout: 30_000 };
const market = 'ETH-PERP',
  risk = '50',
  entry = '3010',
  stop = '2900';
const unit = toUnits('1');
const round = (v, step) => ((v + step / 2n) / step) * step;
const cent = toUnits('0.01');

// Calculate the largest whole number of lots affordable at the worst entry. Keep the fees as fractions until display.
function affordable(m, builderBps) {
  const open = toUnits(entry),
    exit = toUnits(stop),
    lot = toUnits(m.lotSize);
  const maker = toUnits(m.makerFeeBps.value),
    taker = toUnits(m.takerFeeBps.value),
    builder = toUnits(builderBps);
  const divisor = 10000n * unit * unit;
  const perLot = lot * ((open - exit) * 10000n * unit + open * ((maker > taker ? maker : taker) + builder) + exit * (taker + builder));
  const budget = toUnits(risk) * divisor;
  const lots = budget / perLot;
  expect(lots * perLot <= budget && (lots + 1n) * perLot > budget).toBe(true);
  // The review rounds a loss up to the cent: it is never shown smaller than it is.
  const step = cent * divisor;
  return { size: fromUnits(lots * lot), loss: (((lots * perLot + step - 1n) / step) * step) / divisor };
}

// Catches sizing from the displayed mark instead of the signed limit, or forgetting either fee when rounding to the next lot.
test('J-derivatives-34 #1 and #3 the reviewed loss buys the right number of lots with a matching stop', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(30_000);
  const who = run.read().listed;
  const { owner, privateKey } = await wallet(market);
  const read = async (path, more) => (await venueRecord(owner, path, more)).value;
  const listing = (await read('/markets')).find((m) => m.symbol === market);
  const { builder } = await venueStatus(who);
  const { size, loss } = affordable(listing, builder.feeBps);
  await openToTrade(page, who, privateKey);
  await fillTicket(page, { market, side: 'long', size: '0.1', price: entry, stop: '3100' });
  await ticketLeverage(page, '5');
  const form = page.getByRole('form', { name: 'Order for ' + market });
  await sizeIn(form, 'loss');
  await form.getByLabel('How much loss is okay?', { exact: true }).fill(risk);
  const calls = doorCalls(page);
  await expect(form).toContainText(/the auto-sell has to be below 3,000/, wait);
  await expect(theTrade(page).button).toBeDisabled();
  expect(calls.of('submit')).toHaveLength(0);
  // The disclosure arrow is CSS content and can be part of the accessible name.
  const detailsButton = form.getByRole('button').filter({ hasText: /^Details$/ });
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'false');
  await detailsButton.click();
  await expect(detailsButton).toHaveAttribute('aria-expanded', 'true');
  await expect(form.getByLabel('Auto-sell price', { exact: true })).toHaveValue('3100');
  await form.getByLabel('Auto-sell price', { exact: true }).fill(stop);
  await expect(form.getByText(size + ' ETH', { exact: true })).toBeVisible(wait);
  const act = theTrade(page);
  const { sends, words } = await review(act);
  expect(sends, words).toBe(true);
  for (const n of [size, stop]) expect(numbersIn(words).map(toUnits), words).toContain(toUnits(n));
  const dialog = page.getByRole('dialog', { name: /^Review/ });
  const line = dialog.getByText(/^Auto-sell 2,900.*about/).locator('..');
  await expect(line).toContainText(/[−-]/);
  await expect
    .poll(
      async () =>
        toUnits(
          numbersIn(await line.innerText())
            .at(-1)
            .replace('-', ''),
        ),
      wait,
    )
    .toBe(loss);
  await dialog.getByText('Order details', { exact: true }).click();
  const details = async (label) => numbersIn(await dialog.getByText(label, { exact: true }).locator('..').innerText()).map(toUnits);
  await expect.poll(async () => (await details('Limit'))[0], wait).toBe(toUnits(entry));
  const preview = await read('/preview', {
    intent: {
      kind: 'place_order',
      symbol: market,
      side: 'buy',
      type: 'limit',
      amount: size,
      price: entry,
      timeInForce: 'GTC',
      reduceOnly: false,
      clientOrderKey: 'test-risk-preview',
      builderFee: { builder: builder.address, feeBps: builder.feeBps },
    },
  });
  const { liquidationPrice, initialMargin } = preview.perpetual;
  expect(initialMargin.known && liquidationPrice.known).toBe(true);
  // At 5×, the free balance supplies both the mark margin and the loss on buying above the mark.
  // The loss has already reduced equity. It cannot also remain in the isolated position's value.
  const [mark, paid, many] = [listing.mark.value, preview.fill.value.averagePrice, size].map(toUnits);
  const fees = toUnits(preview.venueFee.value.amount) + toUnits(preview.builderFee.value.amount);
  const lossAtMark = (many * (paid - mark)) / unit;
  expect(lossAtMark).toBeGreaterThan(cent);
  const taken = (many * mark) / 5n / unit + lossAtMark;
  const free = toUnits(START) - taken;
  const equity = toUnits(START) - lossAtMark - fees;
  const after = async (name) => (await details(name)).at(-1);
  // Show only whole cents that can be used. The displayed total is the sum of those cents and the rounded position.
  const available = (free / cent) * cent;
  const aside = round(equity - free, cent);
  await expect.poll(() => after('Available'), wait).toBe(available);
  await expect.poll(() => after('Set aside'), wait).toBe(aside);
  await expect.poll(() => after('Equity'), wait).toBe(available + aside);
  expect((await after('Available')) + (await after('Set aside'))).toBe(await after('Equity'));
  // An ETH liquidation in the thousands is displayed to five significant digits.
  expect(toUnits(liquidationPrice.value)).toBeGreaterThanOrEqual(toUnits('1000'));
  await expect.poll(() => details('Liquidation'), wait).toEqual([round(toUnits(liquidationPrice.value), toUnits('0.1'))]);
  expect(calls.of('submit')).toHaveLength(0);
  expect(await read('/open-orders')).toEqual([]);
  await send(act);
  const receipt = await answer(act);
  expect(receipt.result, receipt.words).toBe('accepted');
  expect(calls.of('submit').filter((x) => Boolean(x.body.signature))).toHaveLength(1);
  const orders = (await read('/order-history')).map((h) => h.order).filter((o) => !o.trigger);
  expect(orders).toHaveLength(1);
  expect(orders[0]).toMatchObject({ symbol: market, side: 'buy', status: 'filled' });
  expect(toUnits(orders[0].filled)).toBe(toUnits(size));
  expect(toUnits(orders[0].price)).toBe(toUnits(entry));
  const [position] = await read('/positions');
  expect(toUnits(position.size)).toBe(toUnits(size));
  const exits = await read('/open-orders');
  expect(exits).toHaveLength(1);
  expect(exits[0]).toMatchObject({ symbol: market, side: 'sell', reduceOnly: true, trigger: { role: 'stop_loss' } });
  expect(toUnits(exits[0].trigger.price)).toBe(toUnits(stop));
  expect(toUnits(exits[0].remaining)).toBe(toUnits(size));
  await windowsAway(page);
  await expect
    .poll(() => positionsShown(page), wait)
    .toMatchObject([{ market, side: 'long', size, entry: position.entryPrice, stop: stop + '.0' }]);
});
