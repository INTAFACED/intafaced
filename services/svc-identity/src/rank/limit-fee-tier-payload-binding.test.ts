import { describe, expect, it } from 'vitest';
import { staticFounderDirectory } from '../auth/action-approval-audience.js';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { MemoryActionApprovalStore } from '../auth/action-approval-store.js';
import { identityActionPayloadHash } from '../auth/privileged-dual-control.js';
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

function makeSql(rows: PerkRow[]) {
  let writes = 0;
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').toLowerCase();
    if (text.includes('from rank_thresholds')) {
      return rows.filter((r) => r.rank === values[0]).map((r) => ({ rank: r.rank, perks: r.perks }));
    }
    if (text.includes('update rank_thresholds')) {
      writes += 1;
      for (const r of rows) if (r.rank === values[1]) r.perks = values[0] as PerkRow['perks'];
      return [];
    }
    throw new Error(`unexpected sql: ${text}`);
  };
  const sql = fn as typeof fn & {
    json: (v: unknown) => unknown;
    begin: <T>(optionsOrFn: unknown, fn?: (tx: unknown) => Promise<T>) => Promise<T>;
    writes: number;
    rows: PerkRow[];
    loadTiers(): Promise<void>;
  };
  sql.json = (v: unknown) => v;
  sql.begin = async <T>(optionsOrFn: unknown, cb?: (tx: unknown) => Promise<T>): Promise<T> => {
    const run = typeof optionsOrFn === 'function' ? (optionsOrFn as (tx: unknown) => Promise<T>) : cb!;
    return run(sql);
  };
  sql.rows = rows;
  sql.loadTiers = async () => {};
  Object.defineProperty(sql, 'writes', { get: () => writes });
  return sql as Parameters<typeof changeFeeTier>[0] & {
    writes: number;
    rows: PerkRow[];
    loadTiers(): Promise<void>;
  };
}

/** What a call ends with: the error it threw, or the value it answered. */
function outcome<T>(call: Promise<T>): Promise<unknown> {
  return call.then(
    (value) => value,
    (err: unknown) => err,
  );
}

const FOUNDER_A = '11111111-1111-4111-8111-111111111111';
const FOUNDER_B = '22222222-2222-4222-8222-222222222222';

describe('limit / fee-tier approval payload binding', () => {
  it('refuses an approval whose payload hash does not bind rank and feeDiscountBps / p2pLimitMultiplier', async () => {
    const approvals = new ActionApprovalService(new MemoryActionApprovalStore(), {
      ttlSeconds: 300,
      founders: staticFounderDirectory([FOUNDER_A, FOUNDER_B]),
    });
    const sql = makeSql([
      {
        rank: 0,
        perks: {
          feeDiscountBps: 0,
          p2pLimitMultiplier: 1,
          copyFollowerCap: 0,
          lobbyHostRights: false,
          cardTier: 'none',
          otcAccess: false,
          launchpadTier: 0,
        },
      },
    ]);

    const unboundFeeHash = identityActionPayloadHash('identity.change_fee_tier');
    const feeReq = await approvals.propose(FOUNDER_A, {
      actionType: 'identity.change_fee_tier',
      targetService: 'svc-identity',
      targetId: 'identity.change_fee_tier',
      expectedVersion: '1',
      payloadHash: unboundFeeHash,
      policyVersion: 'v1',
    });
    const feeApproved = await approvals.approve(FOUNDER_B, feeReq.approvalId, unboundFeeHash);

    expect(
      await outcome(
        changeFeeTier(
          sql,
          { rank: 0, feeDiscountBps: 10_000 },
          {
            actorId: FOUNDER_A,
            approvalId: feeApproved.approvalId,
            operationId: feeApproved.operationId,
            targetId: 'identity.change_fee_tier',
          },
          sql,
          approvals,
        ),
      ),
    ).toMatchObject({ code: 'action_approval.payload_mismatch' });

    const unboundLimitHash = identityActionPayloadHash('identity.change_limit');
    const limitReq = await approvals.propose(FOUNDER_A, {
      actionType: 'identity.change_limit',
      targetService: 'svc-identity',
      targetId: 'identity.change_limit',
      expectedVersion: '1',
      payloadHash: unboundLimitHash,
      policyVersion: 'v1',
    });
    const limitApproved = await approvals.approve(FOUNDER_B, limitReq.approvalId, unboundLimitHash);

    expect(
      await outcome(
        changeLimit(
          sql,
          { rank: 0, p2pLimitMultiplier: 1_000_000 },
          {
            actorId: FOUNDER_A,
            approvalId: limitApproved.approvalId,
            operationId: limitApproved.operationId,
            targetId: 'identity.change_limit',
          },
          sql,
          approvals,
        ),
      ),
    ).toMatchObject({ code: 'action_approval.payload_mismatch' });

    expect(sql.writes).toBe(0);
    expect(sql.rows[0]?.perks.feeDiscountBps).toBe(0);
    expect(sql.rows[0]?.perks.p2pLimitMultiplier).toBe(1);
  });
  it('writes only the rank and value the approver reviewed', async () => {
    const approvals = new ActionApprovalService(new MemoryActionApprovalStore(), {
      ttlSeconds: 300,
      founders: staticFounderDirectory([FOUNDER_A, FOUNDER_B]),
    });
    const sql = makeSql([
      {
        rank: 0,
        perks: {
          feeDiscountBps: 0,
          p2pLimitMultiplier: 1,
          copyFollowerCap: 0,
          lobbyHostRights: false,
          cardTier: 'none',
          otcAccess: false,
          launchpadTier: 0,
        },
      },
    ]);
    const approve = async (targetId: string, fields: Record<string, string>) => {
      const hash = identityActionPayloadHash(targetId, fields);
      const req = await approvals.propose(FOUNDER_A, {
        actionType: targetId,
        targetService: 'svc-identity',
        targetId,
        expectedVersion: '1',
        payloadHash: hash,
        policyVersion: 'v1',
      });
      const ok = await approvals.approve(FOUNDER_B, req.approvalId, hash);
      return { actorId: FOUNDER_A, approvalId: ok.approvalId, operationId: ok.operationId, targetId };
    };

    // Approved for 100 bps on rank 0: 10 000 bps on rank 0 is refused.
    const fee100 = await approve('identity.change_fee_tier', { rank: '0', feeDiscountBps: '100' });
    expect(await outcome(changeFeeTier(sql, { rank: 0, feeDiscountBps: 10_000 }, fee100, sql, approvals))).toMatchObject({
      code: 'action_approval.payload_mismatch',
    });
    expect(sql.writes).toBe(0);

    // The reviewed value writes.
    const fee = await approve('identity.change_fee_tier', { rank: '0', feeDiscountBps: '100' });
    expect(await outcome(changeFeeTier(sql, { rank: 0, feeDiscountBps: 100 }, fee, sql, approvals))).toEqual({
      rank: 0,
      feeDiscountBps: 100,
      p2pLimitMultiplier: 1,
    });

    // Approved for multiplier 2: multiplier 3 is refused, 2 writes.
    const lim2 = await approve('identity.change_limit', { rank: '0', p2pLimitMultiplier: '2' });
    expect(await outcome(changeLimit(sql, { rank: 0, p2pLimitMultiplier: 3 }, lim2, sql, approvals))).toMatchObject({
      code: 'action_approval.payload_mismatch',
    });
    const lim = await approve('identity.change_limit', { rank: '0', p2pLimitMultiplier: '2' });
    expect(await outcome(changeLimit(sql, { rank: 0, p2pLimitMultiplier: 2 }, lim, sql, approvals))).toEqual({
      rank: 0,
      feeDiscountBps: 100,
      p2pLimitMultiplier: 2,
    });
    expect(sql.writes).toBe(2);
  });
});
