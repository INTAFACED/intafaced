import { describe, expect, it, vi, afterEach, beforeEach } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { createTokenRouter } from './router.js';
import { TokenError, assertStakesListLimit, type StakeRecord, type TokenService } from './token-service.js';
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
      accessOf: vi.fn(async () => {
        throw new TokenError('table disagrees with ledger', 'token.stake_ledger_mismatch');
      }),
    });
    await expect(createTokenRouter(token).createCaller(signed()).accessOf()).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy('token.stake_ledger_mismatch'),
    });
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
