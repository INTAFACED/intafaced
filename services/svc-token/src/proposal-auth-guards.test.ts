import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createTokenRouter } from './router.js';
import type { TokenService } from './token-service.js';
import { partial } from '@intafaced/service-kit/testing';

/**
 * createProposal, editProposal and governanceHome grant operator rights only through the same guard every other
 * call uses (`requireScope`): an API key never exercises `admin:write`, `admin:treasury` needs a two-factor session, and
 * the token module's jurisdiction check runs for every writer.
 */

const SECRET = 'e'.repeat(32);
const USER_ID = '11111111-1111-4111-8111-111111111111';
const PROPOSAL_ID = 'gov:proposal:intafaced:1:1';
const buildCtx = createEdgeContext({ serviceName: 'svc-token', secret: SECRET });

function ctxFor(overrides: Partial<Principal>, region = 'DE') {
  const principal: Principal = {
    sub: USER_ID,
    userId: USER_ID,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: ['token:stake'],
    tier: 'basic',
    mfa: true,
    expiresAt: new Date(Date.now() + 600_000),
    ...overrides,
  };
  const raw = encodePrincipal(principal);
  return buildCtx({
    id: 'req-10403',
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, region),
      'x-intafaced-region': region,
    },
  });
}

function fakeProposal() {
  const now = new Date('2026-07-15T12:00:00.000Z');
  return {
    id: PROPOSAL_ID,
    kind: 'listing' as const,
    body: {},
    status: 'draft' as const,
    opensAt: new Date('2026-07-16T00:00:00.000Z'),
    closesAt: new Date('2026-07-23T00:00:00.000Z'),
    createdAt: now,
    title: 'Test',
    bodyMd: null,
    discussionLink: null,
    businessKey: 'h1',
    authorId: USER_ID,
    revision: 1,
    votingType: 'basic' as const,
    choices: null,
    snapshot: null,
    ranking: null,
    cancel: null,
    counts: { votes: 0, for: 0, against: 0, abstain: 0 },
  };
}

function setup() {
  const createProposal = vi.fn(async () => fakeProposal());
  const editProposal = vi.fn(async () => fakeProposal());
  const governanceHome = vi.fn(async () => ({ spaceId: 'intafaced', following: false, proposal: { code: null, minStake: null } }));
  const appRouter = createTokenRouter(partial<TokenService>({ createProposal, editProposal, governanceHome }));
  return { createProposal, editProposal, governanceHome, appRouter };
}

const create = { kind: 'listing' as const, title: 'T', handle: 'h1' };

describe('createProposal: operator rights only through requireScope', () => {
  it('an API key holding admin:write is refused FORBIDDEN and never reaches the service', async () => {
    const { appRouter, createProposal } = setup();
    await expect(
      appRouter.createCaller(ctxFor({ scopes: ['admin:write'], kid: 'key-1', mfa: false })).createProposal(create),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(createProposal).not.toHaveBeenCalled();
  });

  it('a session holding admin:treasury without two-factor is refused UNAUTHORIZED and never reaches the service', async () => {
    const { appRouter, createProposal } = setup();
    await expect(appRouter.createCaller(ctxFor({ scopes: ['admin:treasury'], mfa: false })).createProposal(create)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    expect(createProposal).not.toHaveBeenCalled();
  });

  it('a staker in a region the token module is not served in (US) is refused FORBIDDEN', async () => {
    const { appRouter, createProposal } = setup();
    await expect(
      appRouter.createCaller(ctxFor({ scopes: ['token:stake'], tier: 'full' }, 'US')).createProposal(create),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(createProposal).not.toHaveBeenCalled();
  });

  it('an API key holding admin:write and token:stake writes as a staker, never as an operator', async () => {
    const { appRouter, createProposal } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:write', 'token:stake'], kid: 'key-1', mfa: false })).createProposal(create);
    expect(createProposal).toHaveBeenCalledTimes(1);
    expect(createProposal).toHaveBeenCalledWith(expect.objectContaining({ asAdmin: false, createdBy: USER_ID }));
  });

  it('an operator session holding admin:write writes as an operator', async () => {
    const { appRouter, createProposal } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:write'], mfa: true })).createProposal(create);
    expect(createProposal).toHaveBeenCalledWith(expect.objectContaining({ asAdmin: true }));
  });

  it('a two-factor session holding admin:treasury writes as an operator', async () => {
    const { appRouter, createProposal } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:treasury'], mfa: true })).createProposal(create);
    expect(createProposal).toHaveBeenCalledWith(expect.objectContaining({ asAdmin: true }));
  });
});

describe('editProposal: the same guards', () => {
  it('an API key holding admin:write is refused FORBIDDEN', async () => {
    const { appRouter, editProposal } = setup();
    await expect(
      appRouter
        .createCaller(ctxFor({ scopes: ['admin:write'], kid: 'key-1', mfa: false }))
        .editProposal({ proposalId: PROPOSAL_ID, title: 'T' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(editProposal).not.toHaveBeenCalled();
  });

  it('a session holding admin:treasury without two-factor is refused UNAUTHORIZED', async () => {
    const { appRouter, editProposal } = setup();
    await expect(
      appRouter.createCaller(ctxFor({ scopes: ['admin:treasury'], mfa: false })).editProposal({ proposalId: PROPOSAL_ID, title: 'T' }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(editProposal).not.toHaveBeenCalled();
  });

  it('a staker in the US is refused FORBIDDEN', async () => {
    const { appRouter, editProposal } = setup();
    await expect(
      appRouter.createCaller(ctxFor({ scopes: ['token:stake'], tier: 'full' }, 'US')).editProposal({ proposalId: PROPOSAL_ID, title: 'T' }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(editProposal).not.toHaveBeenCalled();
  });
});

describe('governanceHome: operator view only through requireScope', () => {
  it('an API key holding admin:write and token:read reads the member view', async () => {
    const { appRouter, governanceHome } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:write', 'token:read'], kid: 'key-1', mfa: false })).governanceHome();
    expect(governanceHome).toHaveBeenCalledWith(USER_ID, false);
  });

  it('a session holding admin:treasury without two-factor reads the member view', async () => {
    const { appRouter, governanceHome } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:treasury', 'token:read'], mfa: false })).governanceHome();
    expect(governanceHome).toHaveBeenCalledWith(USER_ID, false);
  });

  it('an operator session holding admin:write reads the operator view', async () => {
    const { appRouter, governanceHome } = setup();
    await appRouter.createCaller(ctxFor({ scopes: ['admin:write', 'token:read'], mfa: true })).governanceHome();
    expect(governanceHome).toHaveBeenCalledWith(USER_ID, true);
  });
});
