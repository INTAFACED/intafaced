import { describe, expect, it } from 'vitest';
import { ACTION_APPROVAL_MISSING, stubActionApprovals } from '../auth/privileged-dual-control.js';
import { changeFeeTier, changeLimit } from './limit-fee-tier.js';

type PerkRow = {
  rank: number;
  perks: {
    feeDiscountBps: number;
    p2pLimitMultiplier: number;
    copyFollowerCap: number;
    lobbyHostRights: boolean;
    cardTier: 'none' | 'standard' | 'metal' | 'obsidian';
    otcAccess: boolean;
    launchpadTier: number;
  };
};

function store(rows: PerkRow[]) {
  const state = { writes: 0, loads: 0 };
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').toLowerCase();
    if (text.includes('from rank_thresholds')) {
      const rank = values[0];
      return rows.filter((r) => r.rank === rank).map((r) => ({ rank: r.rank, perks: r.perks }));
    }
    if (text.includes('update rank_thresholds')) {
      state.writes += 1;
      const next = values[0] as PerkRow['perks'];
      const rank = values[1];
      for (const r of rows) {
        if (r.rank === rank) r.perks = next;
      }
      return [];
    }
    throw new Error(`unexpected sql: ${text}`);
  };
  const sql = fn as typeof fn & {
    json: (value: unknown) => unknown;
    begin: <T>(optionsOrFn: unknown, fn?: (tx: unknown) => Promise<T>) => Promise<T>;
    writes: number;
    loads: number;
    rows: PerkRow[];
    loadTiers(): Promise<void>;
  };
  sql.json = (value: unknown) => value;
  sql.begin = async <T>(optionsOrFn: unknown, cb?: (tx: unknown) => Promise<T>): Promise<T> => {
    const run = typeof optionsOrFn === 'function' ? (optionsOrFn as (tx: unknown) => Promise<T>) : cb!;
    return run(sql);
  };
  sql.rows = rows;
  sql.loadTiers = async () => {
    state.loads += 1;
  };
  Object.defineProperty(sql, 'writes', { get: () => state.writes });
  Object.defineProperty(sql, 'loads', { get: () => state.loads });
  return sql as Parameters<typeof changeFeeTier>[0] & {
    writes: number;
    loads: number;
    rows: PerkRow[];
    json: (value: unknown) => unknown;
    loadTiers(): Promise<void>;
  };
}

const ACTOR = '11111111-1111-4111-8111-111111111111';
const CONFIRM = '22222222-2222-4222-8222-222222222222';
const approvals = stubActionApprovals(CONFIRM);

function seeded(): PerkRow {
  return {
    rank: 3,
    perks: {
      feeDiscountBps: 100,
      p2pLimitMultiplier: 2,
      copyFollowerCap: 50,
      lobbyHostRights: false,
      cardTier: 'standard',
      otcAccess: false,
      launchpadTier: 0,
    },
  };
}

describe('limit / fee-tier dual-control (R-onboard)', () => {
  it('missing or same-actor confirm refuses and does not write', async () => {
    const sql = store([seeded()]);
    await expect(
      changeFeeTier(sql, { rank: 3, feeDiscountBps: 150 }, { actorId: ACTOR, targetId: 'identity.change_fee_tier' }, undefined, approvals),
    ).rejects.toMatchObject({
      code: ACTION_APPROVAL_MISSING,
    });
    await expect(
      changeLimit(
        sql,
        { rank: 3, p2pLimitMultiplier: 3 },
        { actorId: ACTOR, confirmActorId: ACTOR, targetId: 'identity.change_limit' },
        undefined,
        approvals,
      ),
    ).rejects.toMatchObject({
      code: ACTION_APPROVAL_MISSING,
    });
    expect(sql.writes).toBe(0);
    expect(sql.rows[0]?.perks.feeDiscountBps).toBe(100);
    expect(sql.rows[0]?.perks.p2pLimitMultiplier).toBe(2);
  });
});
