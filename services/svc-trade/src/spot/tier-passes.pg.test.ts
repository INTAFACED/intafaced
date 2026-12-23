import { afterAll, beforeAll, expect, it } from 'vitest';
import type { TestDatabase } from '@intafaced/db';
import { ALICE, BOB, openTradeDatabase } from './__tests__/saga-trade-fixture.js';
import { parseFeeScheduleJson, previewFeeBps } from './fee-schedule.js';
import { feeTierAt } from './fee-tier-store.js';
import { endExpiredPasses, grantTierPass } from './tier-passes.js';

// The tier read here is the one every spot order is charged at (order-place.ts). No screen shows a pass today, but
// svc-campaigns can still grant one, so a wrong tier would charge a real person the wrong fee without anyone seeing it.
const schedule = parseFeeScheduleJson(
  JSON.stringify({
    published: true,
    version: 'test-tier-pass',
    defaultPairGroup: 'g',
    rows: ['regular', 'test-vip-1', 'test-vip-2'].map((tierId, i) => ({
      pairGroup: 'g',
      tierId,
      zeroFee: false,
      makerBps: String(8 - i),
      takerBps: String(10 - i),
      minFee: null,
    })),
    tierProgram: {
      thresholds: [
        { tierId: 'test-vip-1', minVolume30d: '1000' },
        { tierId: 'test-vip-2', minVolume30d: '5000' },
      ],
      volumeQuotes: ['USDT'],
      snapshotTimeUtc: null,
      downgradeGraceDays: null,
      subAccounts: null,
      botsAndCopy: null,
      application: null,
      trial: null,
    },
  }),
);

let db: TestDatabase | undefined;
let stop: () => Promise<void> = async () => undefined;
beforeAll(async () => {
  ({ db, stop } = await openTradeDatabase());
}, 120_000);
afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);

it('charges the trial pass in force: from its grant, the later one once replaced, and the regular fee from the second it ends', async () => {
  const sql = db!.sql;
  const start = Date.parse('2026-12-01T10:00:00.000Z');
  const at = (seconds: number) => new Date(start + seconds * 1000);
  const grant = (campaignId: string, tierId: string, seconds: number, from: number) =>
    grantTierPass(sql, {
      userId: ALICE,
      campaignId,
      tierId,
      seconds,
      scheduleVersion: 'test-tier-pass',
      grantedBy: 'svc-campaigns',
      at: at(from),
    });
  const takerBps = async (seconds: number, userId = ALICE) =>
    previewFeeBps(schedule, 'taker', 0, { symbol: 'BTC-USDT', tierId: await feeTierAt(sql, schedule, userId, at(seconds)) });

  const spring = await grant('spring', 'test-vip-2', 3600, 0);
  expect(spring).toMatchObject({ granted: true, replaced: null });
  expect(await grant('spring', 'test-vip-2', 3600, 60)).toMatchObject({ granted: false, pass: { endsAt: spring.pass.endsAt } });
  expect([await takerBps(-1), await takerBps(0), await takerBps(0, BOB)]).toEqual([10, 8, 10]);

  // The later pass wins although it names a lower tier and the earlier one had an hour to run.
  expect(await grant('summer', 'test-vip-1', 600, 120)).toMatchObject({ granted: true, replaced: { passKey: spring.pass.passKey } });
  expect([await takerBps(119), await takerBps(120), await takerBps(719)]).toEqual([8, 9, 9]);

  // It ends by its own clock, before and after the sweep has written that down, and it ends once.
  expect(await takerBps(720)).toBe(10);
  expect(await endExpiredPasses(sql, at(719))).toEqual([]);
  expect(await endExpiredPasses(sql, at(720))).toMatchObject([
    { campaignId: 'summer', endReason: 'expired', endedAt: at(720).toISOString() },
  ]);
  expect(await endExpiredPasses(sql, at(4000))).toEqual([]);
  expect([await takerBps(719), await takerBps(720)]).toEqual([9, 10]);
});
