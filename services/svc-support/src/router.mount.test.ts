import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';

const SECRET = 'a-support-mount-test-edge-secret-long';
const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';

const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-support' });

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: USER,
    userId: USER,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['support:read', 'support:write'],
    tier: 'none',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}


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

function stubSupport(overrides: Partial<SupportService> = {}): SupportService {
  return {
    createTicket: vi.fn(async () => ({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      userId: USER,
      category: 'other' as const,
      subject: 'S',
      body: 'B',
      status: 'open' as const,
      assigneeId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })),
    listMyTickets: vi.fn(async () => []),
    listAllTickets: vi.fn(async () => []),
    getTicket: vi.fn(),
    comment: vi.fn(),
    listComments: vi.fn(async () => []),
    setStatus: vi.fn(),
    listKb: vi.fn(async () => [
      {
        id: 'kb-account-access',
        titleKey: 'support.kb.account_access.title',
        bodyKey: 'support.kb.account_access.body',
        revision: 1,
        published: true,
      },
    ]),
    searchKb: vi.fn(async () => [
      {
        id: 'kb-account-access',
        titleKey: 'support.kb.account_access.title',
        bodyKey: 'support.kb.account_access.body',
        revision: 1,
        published: true,
      },
    ]),
    getKbArticle: vi.fn(async (q: string | { id: string }) => {
      const id = typeof q === 'string' ? q : q.id;
      return id === 'kb-account-access'
        ? {
            id: 'kb-account-access',
            titleKey: 'support.kb.account_access.title',
            bodyKey: 'support.kb.account_access.body',
            version: 1,
            revision: 1,
            published: true,
          }
        : null;
    }),
    listOperatorQueue: vi.fn(async () => ({ status: 'empty' as const })),
    peekNext: vi.fn(async () => null),
    claimForOperator: vi.fn(),
    listTicketEvents: vi.fn(async () => []),
    readAccountState: vi.fn(async () => ({ status: 'unread' as const, reason: 'plane_dark' as const })),
    escalate: vi.fn(),
    getCaseFile: vi.fn(async () => null),
    publishKb: vi.fn(async () => ({
      id: 'kb-account-access',
      titleKey: 'support.kb.account_access.title',
      bodyKey: 'support.kb.account_access.body',
      revision: 2,
      published: true,
    })),
    unpublishKb: vi.fn(async () => ({
      id: 'kb-account-access',
      titleKey: 'support.kb.account_access.title',
      bodyKey: 'support.kb.account_access.body',
      revision: 1,
      published: false,
    })),
    ...overrides,
  } as SupportService;
}

afterEach(() => vi.unstubAllEnvs());

describe('svc-support mount', () => {
  it('opens and reads a real ticket without a money or balance door', async () => {
    const support = new SupportService();
    const router = createSupportRouter(support);
    const caller = router.createCaller(signed());
    const opened = await caller.create({
      category: 'account',
      subject: 'Card charge posted twice',
      body: 'Please investigate the repeated charge.',
    });
    const ticket = await caller.get({ ticketId: opened.id });
    expect(ticket).toMatchObject({
      id: opened.id,
      userId: USER,
      status: 'open',
      category: 'account',
      subject: 'Card charge posted twice',
      assigneeId: null,
    });
    for (const field of ['balance', 'amount', 'currency']) expect(ticket).not.toHaveProperty(field);
    expect(Object.keys(router._def.procedures)).not.toContain('balance');
    expect(await caller.getKb({ id: 'unpublished-fixture-article' })).toBeNull();
    expect(await caller.events({ ticketId: opened.id, limit: 100 })).toMatchObject([{ kind: 'opened', actorId: USER, actorRole: 'user' }]);
  });

  it('refuses operator rating and attachment reads without support:ops', async () => {
    const caller = createSupportRouter(stubSupport()).createCaller(signed());
    const ticketId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    await expect(caller.ratingOps({ ticketId })).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'scope.denied' } });
    await expect(caller.attachmentOps({ attachmentId: ticketId })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'scope.denied' },
    });
  });

  it('refuses signed unauthorized ops and settlement before effects with strict policy flags', async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_REGION_FAIL_CLOSED', 'true');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST', '');
    vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', '');
    const setStatus = vi.fn();
    const attemptSettlement = vi.fn();
    const caller = createSupportRouter(stubSupport({ setStatus, attemptSettlement })).createCaller(signed());
    await expect(caller.setStatus({ ticketId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'resolved' })).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { code: 'scope.denied' },
    });
    await expect(caller.settle({ act: 'move_money' })).rejects.toMatchObject({ code: 'FORBIDDEN', cause: { code: 'scope.denied' } });
    expect(setStatus).not.toHaveBeenCalled();
    expect(attemptSettlement).not.toHaveBeenCalled();
  });





















  const TICKET = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';








  it('accountState takes NO userId — there is no platform-wide account lookup here', async () => {
    const support = stubSupport();
    const op = principal({ userId: OP, sub: OP, scopes: ['support:read', 'support:write', 'support:ops'] });
    const caller = createSupportRouter(support).createCaller(signed(op));
    // The input schema is strict about this on purpose: `support:ops` plus a
    // free-text user id would be an authority no scope grants.
    await expect(caller.accountState({ ticketId: TICKET, userId: USER } as { ticketId: string })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    expect(support.readAccountState).not.toHaveBeenCalled();
  });


});
