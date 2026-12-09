import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { formatAmount, parseAmount as amt } from '@intafaced/ledger-client';
import { ACCESS_TIERS } from './economics/staking.js';
import { ActionApprovalConsumeError, stubApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
import { createTokenRouter } from './router.js';
import { TokenError, type StakeRecord, type TokenService } from './token-service.js';
import { userCopy } from './user-copy.js';

// This file proves the blank-list refusal. Since OWNER 258 (1) a dev or test process with no env list screens with
// the owner's unsigned rows (packages/config screening.ts), so the file keeps them out to stay on the blank list.
process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

/**
 * Mount boundary for svc-token — stake/unstake/mintEpoch/yield/buyback must
 * only run for a principal the edge signed. A forgeable principal here is
 * forgeable custody of someone else's IFC (stake), permanent supply inflation
 * (mint), or treasury fee sweeps / burns (yield + buyback).
 */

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
    expiresAt: new Date(Date.now() + 60_000),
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

  it('wires stake amounts as decimal strings — never the raw scaled bigint', async () => {
    // Same class of bug #1100 sealed on /internal/stake. Amount is value×10^18;
    // Amount.toString() emits the scaled integer, and any client that
    // parseAmounts the field reads a stake 10^18× too large (fail-open).
    const staked = amt('10000');
    const operatorTier = ACCESS_TIERS.find((t) => t.name === 'Operator')!;
    const token = stubToken({
      stakeOf: vi.fn(async () => staked),
      accessOf: vi.fn(async () => ({
        staked,
        tier: operatorTier,
        feeDiscountBps: 2000,
      })),
    });

    const stakeOf = await createTokenRouter(token).createCaller(signed()).stakeOf();
    expect(stakeOf.staked).toBe(formatAmount(staked));
    expect(stakeOf.staked).toBe('10000');
    expect(stakeOf.staked).not.toBe(staked.toString());
    expect(amt(stakeOf.staked)).toBe(staked);

    const accessOf = await createTokenRouter(token).createCaller(signed()).accessOf();
    expect(accessOf.staked).toBe('10000');
    expect(accessOf.staked).not.toBe(staked.toString());
    expect(amt(accessOf.staked)).toBe(staked);
    expect(accessOf.tier).toBe('Operator');
    expect(accessOf.feeDiscountBps).toBe(2000);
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
