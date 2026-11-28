/**
 * Maintenance on a position row is planLadderRung's maintenanceRequired.
 * The presenter does not import the test ladder and does not hard-null the field.
 */

import { parseAmount as amt, formatAmount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { DOOR_MARKET_ID, DOOR_NOW, DOOR_USER_ID, positionsOver, storedPositionRow } from './testing/doors.js';
import { planLadderRung, type FuturesLadderPolicy } from './maintenance-ladder.js';
import { presentPosition } from './position-service.js';
import { loadsRefusing } from './testing/module-fence.js';
import { positionsWithFills } from './testing/position-reads.js';

/** An owner policy for the test: one band, so the maintenance figure is easy to check by hand. */
const POLICY: FuturesLadderPolicy = {
  tiers: [{ uptoDepthBps: Number.MAX_SAFE_INTEGER, maintenanceBps: 500 }],
  marginCallBps: 12_000,
  targetBps: 15_000,
  maxTrancheBps: 10_000,
};
const DEPTH = amt('1000000');
const ladder = (policy?: FuturesLadderPolicy) => ({
  depth: {
    async depthNotional() {
      return DEPTH;
    },
  },
  ...(policy ? { policy } : {}),
});

describe('position present uses the liquidation ladder for maintenance', () => {
  it('does not import DEFAULT_FUTURES_LADDER_POLICY', async () => {
    // No owner policy: maintenance is null with its reason, never a placeholder figure.
    const { service, feed } = positionsOver([storedPositionRow()], { ladder: ladder() });
    feed('51000');
    const [row] = await service.listOpen(DOOR_USER_ID);
    expect(row!.markPrice).toBe('51000');
    expect(row!.maintenanceMargin).toBeNull();
    expect(row!.fieldReasons?.maintenanceMargin).toBe('maintenance_policy_unset');
    expect(row!.liquidationPrice).toBeNull();
  });

  it('maintenanceAt calls planLadderRung and presentPosition does not hard-null maintenance', async () => {
    const stored = storedPositionRow();
    const { service, feed } = positionsOver([stored], { ladder: ladder(POLICY) });
    feed('51000');
    const [row] = await service.listOpen(DOOR_USER_ID);
    const rung = planLadderRung({
      position: {
        positionId: stored.id,
        userId: stored.user_id,
        side: 'long',
        size: amt('1'),
        entryPrice: amt('50000'),
        margin: amt('5000'),
        marginAsset: 'USDT',
      },
      markPrice: amt('51000'),
      depthNotional: DEPTH,
      policy: POLICY,
    });
    expect(row!.maintenanceMargin).toBe(formatAmount(rung.maintenanceRequired));
    expect(row!.maintenanceMargin).toBe('2550');
    expect(row).not.toHaveProperty('nextFundingTimestamp');
  });

  it('listOpen presents through presentListed', async () => {
    // listOpen reads the mark itself (the fill figures carry none): dark is null with a reason, then the fed price.
    const { service, feed, marks } = positionsOver([storedPositionRow()], { ladder: ladder(POLICY) });
    const [dark] = await service.listOpen(DOOR_USER_ID);
    expect(dark!.markPrice).toBeNull();
    expect(dark!.maintenanceMargin).toBeNull();
    expect(dark!.liquidationPrice).toBeNull();
    expect(dark!.fieldReasons).toMatchObject({ markPrice: 'mark_missing', maintenanceMargin: 'mark_missing' });
    feed('49000');
    const [lit] = await service.listOpen(DOOR_USER_ID);
    expect(lit!.markPrice).toBe('49000');
    expect(lit!.maintenanceMargin).not.toBeNull();
    expect(lit!.fees).toBeNull();
    marks.clear('dddddddd-dddd-4ddd-8ddd-dddddddddddd');
    expect((await service.listOpen(DOOR_USER_ID))[0]!.markPrice).toBeNull();
  });
});

describe('no placeholder ladder and no maintenance figure the read paths did not compute', () => {
  it('position-service.ts loads with the test ladder (DEFAULT_FUTURES_LADDER_POLICY) refused, so no path of it can reach one', async () => {
    const fence = await loadsRefusing('futures/position-service.ts', ['futures/ladder-policy.test-harness.ts']);
    expect(fence.reached).toEqual([]);
    expect(fence.error).toBeNull();
    expect(fence.notInForce).toEqual([]);
  });

  it('presentPosition carries the maintenance it is handed, never a hard null, and names no funding time', () => {
    const open = storedPositionRow();
    const given = presentPosition(open, { markPrice: '51000', maintenanceMargin: '2550' });
    expect(given.maintenanceMargin).toBe('2550');
    expect(given.fieldReasons).not.toHaveProperty('maintenanceMargin');
    // Not handed one: null with the reason it was not, never a bare null.
    const unread = presentPosition(open);
    expect(unread.maintenanceMargin).toBeNull();
    expect(unread.fieldReasons?.maintenanceMargin).toBe('mark_not_read');
    const reasoned = presentPosition(open, { markPrice: '51000', maintenanceMargin: null, maintenanceReason: 'depth_unknown' });
    expect(reasoned.fieldReasons?.maintenanceMargin).toBe('depth_unknown');
    for (const row of [given, unread, reasoned, presentPosition(storedPositionRow({ status: 'closed', closed_at: DOOR_NOW }))]) {
      expect(row).not.toHaveProperty('nextFundingTimestamp');
    }
  });

  it('every read path takes its mark from the mark gate and its maintenance from the ladder, never from the fill figures', async () => {
    const stored = storedPositionRow();
    const fills = [{ position_id: stored.id, realized: null, closed: null, opened: '1', fees: '3' }];
    const { service, feed, marks } = positionsWithFills([stored], fills, { ladder: ladder(POLICY) });
    const reads = {
      listOpen: async () => (await service.listOpen(DOOR_USER_ID))[0]!,
      get: () => service.get(DOOR_USER_ID, stored.id),
    };
    for (const [path, read] of Object.entries(reads)) {
      // Dark: the fills are there (their fees show), yet no mark and no maintenance: the figures carry neither.
      marks.clear(DOOR_MARKET_ID);
      const dark = await read();
      expect(dark.fees, path).toBe('3');
      expect(dark.markPrice, path).toBeNull();
      expect(dark.maintenanceMargin, path).toBeNull();
      expect(dark.liquidationPrice, path).toBeNull();
      expect(dark.fieldReasons, path).toMatchObject({ markPrice: 'mark_missing', maintenanceMargin: 'mark_missing' });
      // A quote too old to mark with is the gate's mark_unusable, not a figure.
      marks.set({ marketId: DOOR_MARKET_ID, price: '51000', quality: 'mid', asOfMs: DOOR_NOW.getTime() - 24 * 3_600_000 });
      expect((await read())?.fieldReasons?.markPrice, path).toBe('mark_unusable');
      // Fed: the gate's price, and the ladder's maintenance at it.
      feed('51000');
      const lit = await read();
      expect(lit.markPrice, path).toBe('51000');
      expect(lit.maintenanceMargin, path).toBe('2550');
      expect(lit.fees, path).toBe('3');
    }
  });
});
