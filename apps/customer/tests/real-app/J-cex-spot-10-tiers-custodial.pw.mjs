// World: book, market
import { test, expect } from './journey.mjs';
import { api, bestPrices, fromUnits, fund, journeyState, otherTrader, toUnits } from './stack.mjs';
import { awayBid, deskPath, fundedTrader, signIn } from './desk.mjs';
import { utcMinuteOf } from './clock.mjs';
import { SCHEDULE, VIP_FROM, myTier, publish, publishTiers, tierDetails } from './cex-spot-10.mjs';
import { buyForm, checkOf, feeLine, fillsOf, pct, tab } from './cex-spot-10-desk.mjs';

// J-cex-spot-10's checks of today's custodial desk that wait for a tier snapshot, #6 and #11, custody on by design
// (CUSTODIAL_PART in tooling/scripts/launch-custody.mjs). The rest are in J-cex-spot-10-custodial.pw.mjs, which took 12
// minutes with these two and held up every run. Titled "part of", they count for no step.
const J = 'J-cex-spot-10';
const run = journeyState(`${J}-tiers-${process.env.JOURNEY_RUN_ID ?? 'local'}`);

test.describe.configure({ mode: 'default' });

function account() {
  const who = run.read().account;
  if (!who) throw new Error(`${J}'s start made no account, so this step has no one to act as`);
  return who;
}

test(`${J} starts, on today's custodial desk: a verified TEST account with TEST 5000 USDT`, async ({ page }) => {
  run.reset({ account: await fundedTrader(page, 'js10t', '5000') });
});

test(`${J}, part of #6, checked on today's custodial desk: crosses the threshold during the day: the tier changes at the next snapshot, and its row shows the figures`, async ({
  page,
}) => {
  // Two schedule versions, a fill, and a wait of up to three minutes for the snapshot.
  test.setTimeout(360_000);
  const who = account();
  const client = await api(who);
  const { version, snapshotAt } = await publishTiers(150_000, `TEST tier programme, VIP from ${VIP_FROM}, snapshot due`);
  const deskCheck = async () => {
    await page.goto(deskPath());
    await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
    await page.mouse.move(0, 600);
    await tab(page, 'Limit').click();
    await page.getByRole('combobox', { name: 'Time in force' }).click();
    await page.getByRole('option', { name: 'Post only', exact: true }).click();
    await buyForm(page)
      .getByRole('textbox', { name: 'Price' })
      .fill(await awayBid(95));
    return checkOf(page, () => buyForm(page).getByRole('textbox', { name: 'Amount' }).fill('0.001'));
  };
  try {
    // A market buy on BTC/USDT for more than the rest of the threshold, during the day.
    fund(who.email, 'USDT', '2000');
    let now = await myTier(client);
    expect(now.tier).toBe('regular');
    for (let attempt = 0; attempt < 3 && now.volume.reaches === 'regular'; attempt += 1) {
      const { ask } = await bestPrices('BTC/USDT');
      const want = toUnits(now.next.remaining) + toUnits('25');
      const step = 10n ** 13n; // 0.00001 BTC
      const amount = fromUnits(((want * 10n ** 18n) / toUnits(ask) / step + 1n) * step);
      const bought = await client.post('/api/v1/orders', {
        symbol: 'BTC/USDT',
        side: 'buy',
        type: 'market',
        amount,
        clientOrderId: `js10-tier-${attempt}-${Date.now().toString(36)}`,
      });
      expect(bought.status, JSON.stringify(bought.body).slice(0, 300)).toBeLessThan(300);
      await fillsOf(client, 'BTC/USDT', bought.body.id);
      const was = toUnits(now.volume.amount);
      await expect.poll(async () => toUnits((now = await myTier(client)).volume.amount) > was, { timeout: 30_000 }).toBe(true);
    }
    // The volume reaches the TEST VIP tier, but the tier stays regular until the snapshot: never mid-day.
    expect(now).toMatchObject({ tier: 'regular', volume: { reaches: 'test-vip-1' }, next: null, nextSnapshotAt: snapshotAt.toISOString() });
    expect(Date.now()).toBeLessThan(snapshotAt.getTime());
    await signIn(page, who);
    await page.goto('/fees/my-tier');
    await tierDetails(page);
    await expect(page.locator('h2[data-tier=regular]')).toHaveText('Your tier: Regular');
    await expect(page.locator('[data-reaches=test-vip-1]')).toHaveText('At the next snapshot this volume reaches: test-vip-1');
    // A new order before the snapshot is still checked at the regular maker rate.
    expect(await deskCheck()).toMatchObject({ feeRole: 'maker', feeBps: 8, feeTier: 'regular' });

    // The snapshot runs at its minute and the tier changes; its row keeps the figures it used.
    await expect
      .poll(async () => (await myTier(client)).tier, { timeout: snapshotAt.getTime() - Date.now() + 90_000, intervals: [5_000] })
      .toBe('test-vip-1');
    const after = await myTier(client);
    expect(after.lastSnapshot).toMatchObject({
      instant: snapshotAt.toISOString(),
      tierId: 'test-vip-1',
      volume30d: now.volume.amount,
      countedFills: now.volume.fills,
      scheduleVersion: version,
    });
    expect(after.lastSnapshot.key).toMatch(new RegExp(`^tier-snapshot:${utcMinuteOf(snapshotAt)}Z:`));
    expect(after.snapshots[0]).toEqual(after.lastSnapshot);

    await page.goto('/fees/my-tier');
    await tierDetails(page);
    await expect(page.locator('h2[data-tier=test-vip-1]')).toHaveText('Your tier: test-vip-1');
    const minute = `${utcMinuteOf(snapshotAt).replace('T', ' ')} UTC`;
    await expect(page.locator('[data-tier-page=tier]')).toContainText(`From the snapshot at ${minute}.`);
    const row = page.locator(`tr[data-snapshot="${after.lastSnapshot.key}"]`);
    await expect(row.locator('th')).toHaveText(minute);
    await expect(row.locator('td')).toHaveText(['test-vip-1', now.volume.amount, String(now.volume.fills), version]);

    // A new order is now checked at the TEST VIP maker rate.
    const check = await deskCheck();
    expect(check).toMatchObject({ feeRole: 'maker', feeBps: 6, feeTier: 'test-vip-1' });
    await expect(feeLine(page)).toHaveText(`Fee ${pct(6)} · maker`);
  } finally {
    await publish(SCHEDULE, 'tier programme off');
  }
});

test(`${J}, part of #11, checked on today's custodial desk: reads the fee and volume API: the same rates and volume as the screen`, async ({
  page,
}) => {
  // A schedule version with the programme, a wait of up to three minutes for its snapshot, then none.
  test.setTimeout(360_000);
  const who = account();
  const client = await api(who);
  const feesOf = async (c) => {
    const { status, body } = await c.get('/api/v1/account/fees');
    expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
    return body;
  };
  const { version, snapshotAt } = await publishTiers(70_000, `TEST tier programme, VIP from ${VIP_FROM}, for the fee API`);
  try {
    // #6's market buy keeps this account over the TEST threshold, so the programme's own snapshot puts it on the TEST VIP
    // tier (#6's snapshot may already hold it there: a programme published again reads the last snapshot until the next).
    await expect
      .poll(async () => (await myTier(client)).lastSnapshot?.instant ?? null, {
        timeout: snapshotAt.getTime() - Date.now() + 90_000,
        intervals: [5_000],
      })
      .toBe(snapshotAt.toISOString());
    const tier = await myTier(client);
    expect(tier).toMatchObject({ tier: 'test-vip-1', lastSnapshot: { tierId: 'test-vip-1', scheduleVersion: version } });

    // The fee API answers the rates this account pays: the TEST VIP row, with no rank discount on a new TEST account.
    const mine = (await feesOf(client))['BTC/USDT'];
    expect(mine).toMatchObject({
      symbol: 'BTC/USDT',
      tier: 'test-vip-1',
      makerBps: 6,
      takerBps: 9,
      maker: '0.0006',
      taker: '0.0009',
      discountBps: 0,
      version,
    });
    // Another account is answered at its own tier, never this one's.
    const other = await api(otherTrader());
    const theirTier = (await myTier(other)).tier;
    expect((await feesOf(other))['BTC/USDT']).toMatchObject({ tier: theirTier });

    // The desk shows the same rates, and its order check prices a resting order at the same maker rate.
    await signIn(page, who);
    await page.goto(deskPath());
    await expect(page.getByRole('button', { name: 'Buy BTC' })).toBeVisible();
    await expect(buyForm(page).getByTestId('dk-fees-mine')).toHaveText(
      `Your rates: maker ${pct(mine.makerBps)} · taker ${pct(mine.takerBps)}`,
    );
    await page.mouse.move(0, 600);
    await tab(page, 'Limit').click();
    await page.getByRole('combobox', { name: 'Time in force' }).click();
    await page.getByRole('option', { name: 'Post only', exact: true }).click();
    await buyForm(page)
      .getByRole('textbox', { name: 'Price' })
      .fill(await awayBid(95));
    const check = await checkOf(page, () => buyForm(page).getByRole('textbox', { name: 'Amount' }).fill('0.001'));
    expect(check).toMatchObject({ feeRole: 'maker', feeBps: mine.makerBps, feeTier: mine.tier });

    // My tier shows the same volume the volume API counts, and the snapshot row the same figures.
    const now = await myTier(client);
    await page.goto('/fees/my-tier');
    await tierDetails(page);
    await expect(page.locator('h2[data-tier=test-vip-1]')).toHaveText('Your tier: test-vip-1');
    await expect(page.locator(`[data-volume="${now.volume.amount}"]`)).toHaveText(
      `${now.volume.amount} counted toward the next snapshot so far, from ${now.volume.fills} trades`,
    );
    const row = page.locator(`tr[data-snapshot="${now.lastSnapshot.key}"]`);
    await expect(row.locator('td')).toHaveText([
      now.lastSnapshot.tierId,
      now.lastSnapshot.volume30d,
      String(now.lastSnapshot.countedFills),
      now.lastSnapshot.scheduleVersion,
    ]);
  } finally {
    await publish(SCHEDULE, 'tier programme off');
  }
  // With the programme off, the API is back to the regular rates.
  expect((await feesOf(client))['BTC/USDT']).toMatchObject({ tier: 'regular', makerBps: 8, takerBps: 10 });
});
