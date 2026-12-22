import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { StepUpCheckError, type StepUpCheck } from '@intafaced/contracts/step-up-check';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { STAKE_TIERS } from './economics/staking.js';
import { ActionApprovalConsumeError, stubApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { createTokenRouter } from './router.js';
import { TokenError, assertProposalListLimit, assertStakesListLimit, type StakeRecord, type TokenService } from './token-service.js';
import { userCopy } from './user-copy.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

const SECRET = 'a-token-mount-test-edge-secret-long-enough';
const USER = '11111111-1111-4111-8111-111111111111';
const CONFIRM = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const APPROVAL = { approvalId: 'appr-1', operationId: 'op-1' } as const;

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-token' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['token:read', 'token:stake'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
    ...overrides,
  } as Principal;
}

const anonymous = () => edgeContext({ headers: { 'x-intafaced-region': 'DE' }, id: 'req-anon' });

function signed(p: Principal = principal()) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

function forged(p: Principal = principal()) {
  return edgeContext({
    headers: { 'x-intafaced-principal': encodePrincipal(p), 'x-intafaced-region': 'DE' },
    id: 'req-forged',
  });
}

function stakeRecord(overrides: Partial<StakeRecord> = {}): StakeRecord {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    userId: USER,
    amount: amt('1000'),
    tier: 'flex',
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    unlocksAt: null,
    status: 'active',
    ...overrides,
  };
}

function stubToken(overrides: Partial<TokenService> = {}): TokenService {
  return {
    stakeOf: vi.fn(async () => 0n),
    accessOf: vi.fn(async () => ({ staked: 0n, tier: { name: 'Base' }, feeDiscountBps: 0 })),
    stake: vi.fn(async () => stakeRecord()),
    unstake: vi.fn(async () => stakeRecord({ status: 'closed' })),
    getStake: vi.fn(async () => stakeRecord()),
    listStakes: vi.fn(async () => [stakeRecord()]),
    mintEpoch: vi.fn(async (epoch: number) => ({ epoch, minted: amt('136000') })),
    mintNextEpoch: vi.fn(async () => ({ epoch: 0, minted: amt('136000') })),
    nextEmissionEpoch: vi.fn(async () => 0),
    distributeRevenue: vi.fn(async () => ({
      windowId: 'w1',
      distributed: amt('100'),
      recipients: 1,
      skipped: 0,
      alreadyPaid: 0,
    })),
    recordBuyback: vi.fn(async () => ({
      runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      burned: amt('50'),
      toRewards: amt('50'),
    })),
    burnedSupply: vi.fn(async () => amt('0')),
    closeProposal: vi.fn(async () => ({
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      kind: 'fee_param' as const,
      body: {},
      status: 'passed' as const,
      opensAt: new Date('2026-07-15T00:00:00.000Z'),
      closesAt: new Date('2026-07-22T00:00:00.000Z'),
      createdAt: new Date('2026-07-15T00:00:00.000Z'),
      title: null,
      bodyMd: null,
      discussionLink: null,
      businessKey: null,
      authorId: null,
      revision: 1,
      votingType: 'basic' as const,
      choices: null,
      snapshot: null,
      ranking: null,
      cancel: null,
      choiceTally: null,
      counts: { votes: 1, for: 1, against: 0, abstain: 0 },
      tally: {
        forWeight: amt('1000'),
        againstWeight: amt('0'),
        abstainWeight: amt('0'),
        totalWeight: amt('1000'),
        voterCount: 1,
      },
      execute: null,
    })),
    ...overrides,
  } as TokenService;
}

describe('svc-token mount — authorisation', () => {
  it('refuses anonymous callers on stake mutations', async () => {
    let called = false;
    const token = stubToken({
      stake: vi.fn(async () => {
        called = true;
        return stakeRecord();
      }),
    });

    await expect(
      createTokenRouter(token)
        .createCaller(anonymous())
        .stake({ amount: '1000', tier: 'flex', stakeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(called).toBe(false);
  });

  it('refuses a self-asserted principal, however privileged it claims to be', async () => {
    const ctx = forged(principal({ scopes: ['token:stake', 'admin:treasury'], tier: 'full', mfa: true }));
    expect(ctx.principal).toBeNull();

    await expect(
      createTokenRouter(stubToken())
        .createCaller(ctx)
        .stake({ amount: '1000', tier: 'flex', stakeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
    ).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
  });

  it('accepts an edge-signed principal with token:stake', async () => {
    const token = stubToken();
    const result = await createTokenRouter(token)
      .createCaller(signed())
      .stake({ amount: '1000', tier: 'flex', stakeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' });
    expect(result.userId).toBe(USER);
    expect(result.amount).toBe('1000');
    expect(token.stake).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: USER,
        amount: amt('1000'),
        tier: 'flex',
        stakeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    );
  });

  it('refuses a signed stake before service effects when screening is explicitly strict and unconfigured', async () => {
    const prior = {
      failClosed: process.env.INTAFACED_SCREENING_FAIL_CLOSED,
      regions: process.env.INTAFACED_SANCTIONS_REGIONS,
      source: process.env.INTAFACED_SANCTIONS_LIST_SOURCE,
    };
    const token = stubToken();
    try {
      process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'on';
      delete process.env.INTAFACED_SANCTIONS_REGIONS;
      delete process.env.INTAFACED_SANCTIONS_LIST_SOURCE;

      let caught: unknown;
      try {
        await createTokenRouter(token)
          .createCaller(signed())
          .stake({ amount: '50', tier: 'm12', stakeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
      } catch (error) {
        caught = error;
      }

      expect(caught).toMatchObject({
        code: 'FORBIDDEN',
        cause: { code: 'denied.screening_unconfigured' },
      });
      expect(token.stake).not.toHaveBeenCalled();
    } finally {
      if (prior.failClosed === undefined) delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
      else process.env.INTAFACED_SCREENING_FAIL_CLOSED = prior.failClosed;
      if (prior.regions === undefined) delete process.env.INTAFACED_SANCTIONS_REGIONS;
      else process.env.INTAFACED_SANCTIONS_REGIONS = prior.regions;
      if (prior.source === undefined) delete process.env.INTAFACED_SANCTIONS_LIST_SOURCE;
      else process.env.INTAFACED_SANCTIONS_LIST_SOURCE = prior.source;
    }
  });

  it('refuses stake when KYC tier is none (jurisdiction matrix on token)', async () => {
    const token = stubToken();
    await expect(
      createTokenRouter(token)
        .createCaller(signed(principal({ tier: 'none' })))
        .stake({ amount: '1000', tier: 'flex', stakeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(token.stake).not.toHaveBeenCalled();
  });

  it('refuses omit stakeId at the door so a retry cannot mint a second stake', async () => {
    const token = stubToken();
    await expect(
      createTokenRouter(token)
        .createCaller(signed())
        .stake({ amount: '1000', tier: 'flex' } as never),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(token.stake).not.toHaveBeenCalled();
  });

  it('maps table/ledger stake drift to PRECONDITION_FAILED — no discount off the table', async () => {
    const token = stubToken({
      stakeOf: vi.fn(async () => {
        throw new TokenError('table disagrees with ledger', 'token.stake_ledger_mismatch');
      }),
      accessOf: vi.fn(async () => {
        throw new TokenError('table disagrees with ledger', 'token.stake_ledger_mismatch');
      }),
    });
    await expect(createTokenRouter(token).createCaller(signed()).stakeOf()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.stake_ledger_mismatch'),
    });
    await expect(createTokenRouter(token).createCaller(signed()).accessOf()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.stake_ledger_mismatch'),
    });
  });
});

describe('svc-token mount — yield + buyback', () => {
  it('refuses to spend a source-list approval on a comma-joined lookalike before the ledger move', async () => {
    const shown = [
      { module: 'cards', amount: '100' },
      { module: 'swap', amount: '1' },
    ];
    const lookalike = [{ module: 'cards:100,swap', amount: '1' }];
    const admin = signed(principal({ scopes: ['admin:treasury'], mfa: true }));

    let shownHash = '';
    const capture: ActionApprovalConsumer = {
      async consume(input) {
        shownHash = input.payloadHash;
        return stubApprovalConsumer(CONFIRM).consume(input);
      },
    };

    const shownToken = stubToken();
    const shownResult = await createTokenRouter(shownToken, { approvals: capture })
      .createCaller(admin)
      .distributeRevenue({ windowId: 'w1', sources: shown, ...APPROVAL });
    expect(shownResult.confirmOperatorId).toBe(CONFIRM);
    expect(shownToken.distributeRevenue).toHaveBeenCalledWith({
      windowId: 'w1',
      sources: [
        { module: 'cards', amount: amt('100') },
        { module: 'swap', amount: amt('1') },
      ],
    });

    let presentedHash = '';
    const locked: ActionApprovalConsumer = {
      async consume(input) {
        presentedHash = input.payloadHash;
        if (input.payloadHash !== shownHash) {
          throw new ActionApprovalConsumeError('payload hash does not match the approved action', 'action_approval.consume_failed');
        }
        return stubApprovalConsumer(CONFIRM).consume(input);
      },
    };

    const otherToken = stubToken();
    await expect(
      createTokenRouter(otherToken, { approvals: locked })
        .createCaller(admin)
        .distributeRevenue({ windowId: 'w1', sources: lookalike, ...APPROVAL }),
    ).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      cause: { code: 'action_approval.consume_failed' },
    });
    expect(presentedHash).not.toBe('');
    expect(presentedHash).not.toBe(shownHash);
    expect(otherToken.distributeRevenue).not.toHaveBeenCalled();
  });
});

describe('svc-token mount — governance roles', () => {
  // Catches: a governance role handed out without the founder's own step-up, or on their own approval; wire-replay.test.ts wires no step-up.
  it('gives no role without the step-up and a second founder', async () => {
    const setGovernanceRole = vi.fn(async () => ({ userId: 'u-2', role: 'admin' as const, revision: 1 }));
    const token = stubToken({ precheckGovernanceRole: vi.fn(async () => undefined), setGovernanceRole });
    const admin = signed(principal({ scopes: ['admin:read', 'admin:write'], mfa: true }));
    const passed: StepUpCheck = { require: async () => ({ stepUpEventId: 'TEST', consumedAt: null, replayed: false }) };
    const refused: StepUpCheck = {
      require: async () => {
        throw new StepUpCheckError('TEST not confirmed', 'identity.step_up_required');
      },
    };
    const ask = (stepUp: StepUpCheck | null, approver = CONFIRM) =>
      createTokenRouter(token, { approvals: stubApprovalConsumer(approver), stepUp })
        .createCaller(admin)
        .governance.setRole({ userId: 'u-2', role: 'admin', expectedRevision: 0, stepUpApprovalId: 'step-1', ...APPROVAL });

    await expect(ask(null)).rejects.toMatchObject({ cause: { code: 'identity.step_up_unavailable' } });
    await expect(ask(refused)).rejects.toMatchObject({ cause: { code: 'identity.step_up_required' } });
    await expect(ask(passed, USER)).rejects.toThrow();
    expect(setGovernanceRole).not.toHaveBeenCalled();
    expect(await ask(passed)).toMatchObject({ role: 'admin', confirmOperatorId: CONFIRM });
  });
});

describe('svc-token mount — governance close', () => {
  it('listProposals omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const token = stubToken({
      listProposals: async (input: { limit?: number } = {}) => {
        assertProposalListLimit(input.limit);
        return [];
      },
    });
    const caller = createTokenRouter(token).createCaller(signed(principal({ scopes: ['token:read'] })));
    await expect(caller.listProposals({})).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.proposal_list_limit_unset'),
    });
    await expect(caller.listProposals()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.proposal_list_limit_unset'),
    });
    expect(userCopy('token.proposal_list_limit_unset')).not.toMatch(/50/);
    await expect(caller.listProposals({ limit: 50 })).resolves.toEqual([]);
  });
});

describe('svc-token mount — the public surface', () => {
  it('listStakes omit is PRECONDITION_FAILED — never invents a 50-row page', async () => {
    const token = stubToken({
      listStakes: async (_userId: string, _status?: 'active' | 'closed' | 'pending' | 'all', limit?: number) => {
        assertStakesListLimit(limit);
        return [];
      },
    });
    const caller = createTokenRouter(token).createCaller(signed(principal({ scopes: ['token:read'] })));
    await expect(caller.listStakes({ status: 'active' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.stakes_list_limit_unset'),
    });
    await expect(caller.listStakes()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.stakes_list_limit_unset'),
    });
    expect(userCopy('token.stakes_list_limit_unset')).not.toMatch(/50/);
    await expect(caller.listStakes({ limit: 50 })).resolves.toEqual([]);
  });
});

describe('svc-token mount — owner reads', () => {
  const STAKE = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  function reader() {
    return createTokenRouter(stubToken()).createCaller(signed(principal({ scopes: ['token:read'] })));
  }

  it('refuses a session without token:read', async () => {
    const token = stubToken({
      previewUnstake: vi.fn(),
      yieldHistory: vi.fn(),
      revenueShareHistory: vi.fn(),
      myVotes: vi.fn(),
      emissionSchedule: vi.fn(),
    });
    const caller = createTokenRouter(token).createCaller(signed(principal({ scopes: ['token:stake'] })));
    await expect(caller.terms()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.stakePreview({ amount: '1', tier: 'flex' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.unstakePreview({ stakeId: STAKE })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.yieldHistory({ limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.revenueShareHistory({ limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.myVotes({ limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.emissionSchedule({ count: 2 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(token.previewUnstake).not.toHaveBeenCalled();
    expect(token.yieldHistory).not.toHaveBeenCalled();
    expect(token.revenueShareHistory).not.toHaveBeenCalled();
    expect(token.myVotes).not.toHaveBeenCalled();
    expect(token.emissionSchedule).not.toHaveBeenCalled();
  });

  it('publishes stake tiers from STAKE_TIERS and the staking asset only when TOKEN_ASSET_ID is set', async () => {
    const previous = process.env.TOKEN_ASSET_ID;
    try {
      delete process.env.TOKEN_ASSET_ID;
      const unpublished = await reader().terms();
      expect(unpublished.stakingAsset).toEqual({
        published: false,
        assetId: null,
        reason: 'staking_asset_unpublished',
      });
      expect(unpublished.tiers.map((tier) => [tier.name, tier.lockDays, tier.multiplierBps])).toEqual(
        (['flex', 'm3', 'm12'] as const).map((name) => [name, STAKE_TIERS[name].lockDays, STAKE_TIERS[name].multiplierBps]),
      );
      expect(unpublished.tiers.every((tier) => tier.minimumStake === null && tier.minimumStakeReason === 'stake_minimum_unpublished')).toBe(
        true,
      );

      process.env.TOKEN_ASSET_ID = '  TST  ';
      const published = await reader().terms();
      expect(published.stakingAsset).toEqual({ published: true, assetId: 'TST' });

      process.env.TOKEN_ASSET_ID = '   ';
      const blank = await reader().terms();
      expect(blank.stakingAsset.published).toBe(false);
      expect(blank.stakingAsset).not.toHaveProperty('assetId', 'IFC');
    } finally {
      if (previous === undefined) delete process.env.TOKEN_ASSET_ID;
      else process.env.TOKEN_ASSET_ID = previous;
    }
  });

  it('refuses stakePreview for an unknown tier or an unpublished asset', async () => {
    const previous = process.env.TOKEN_ASSET_ID;
    try {
      delete process.env.TOKEN_ASSET_ID;
      await expect(reader().stakePreview({ amount: '1', tier: 'm3' })).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: userCopy('token.staking_asset_unpublished'),
      });
      process.env.TOKEN_ASSET_ID = 'TST';
      await expect(reader().stakePreview({ amount: '1', tier: 'nope' })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        message: userCopy('token.stake_tier_unknown'),
      });
      const preview = await reader().stakePreview({ amount: '2', tier: 'flex' });
      expect(preview.multiplierBps).toBe(STAKE_TIERS.flex.multiplierBps);
      expect(preview.unlocksAt).toBeNull();
    } finally {
      if (previous === undefined) delete process.env.TOKEN_ASSET_ID;
      else process.env.TOKEN_ASSET_ID = previous;
    }
  });
});
