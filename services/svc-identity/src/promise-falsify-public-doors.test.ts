import { randomUUID } from 'node:crypto';
import { affiliatePayoutLedgerOver } from './ledger-client.js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import {
  createEdgeContext,
  encodePrincipal,
  rawBodyOf,
  retainRawBody,
  serviceAuthHeadersForBody,
  signPrincipalHeader,
  verifyServiceHeaders,
} from '@intafaced/contracts';
import { AuthError, publishedSubAccountsListLimit, type AuthService } from './auth/auth-service.js';
import type { RankService } from './rank/rank-service.js';
import { MemoryLedger, formatAmount, houseFees, parseAmount, recipes, rewardsEngine, userAvailable } from '@intafaced/ledger-client';
import { MemoryAccrualStore } from './affiliates/accrual-store.js';
import type { FreezeService } from './affiliates/freeze-service.js';
import type { CommissionRow } from './affiliates/commission.js';
import { BOOT_TIMEOUT_MS, BOOT_INTERNAL_SECRET, bootIdentity, type SqlCall } from './boot.testkit.js';
import { createIdentityRouter } from './router.js';
import { stubActionApprovals } from './auth/privileged-dual-control.js';

const EDGE_SECRET = 'identity-promise-falsify-public-doors-edge-secret-32';
const INTERNAL_SECRET = 'identity-promise-falsify-public-doors-internal';
const OWNER = '11111111-1111-4111-8111-111111111111';
const GHOST = '00000000-0000-4000-8000-000000000099';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const PAYER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const BENE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const FEE_EVT = 'fee-evt-promise-falsify-door';
const ASSET = 'USDT';

const publishedLaw = {
  published: true as const,
  tiers: [{ hop: 0, rate: '0.130' }],
};

const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-identity' });

type Book = {
  id: string;
  parentUserId: string;
  label: string;
  purpose: string | null;
  revoked: boolean;
  frozen: boolean;
  kind: 'standard';
  nickname: string | null;
  createdAt: Date;
};

class MemorySubAccountAuth {
  readonly books = new Map<string, Book>();

  async accountState(userId: string) {
    return { userId, status: 'active' as const, kycTier: 'basic' as const, archived: false };
  }

  async createSubAccount(userId: string, label: string, purpose?: string): Promise<{ id: string }> {
    const id = randomUUID();
    this.books.set(id, {
      id,
      parentUserId: userId,
      label,
      purpose: purpose ?? null,
      revoked: false,
      frozen: false,
      kind: 'standard',
      nickname: null,
      createdAt: new Date('2026-08-15T00:00:00.000Z'),
    });
    return { id };
  }

  async listSubAccounts(userId: string, limit: number): Promise<Book[]> {
    const published = publishedSubAccountsListLimit(limit);
    return [...this.books.values()]
      .filter((b) => b.parentUserId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, published);
  }

  async revokeSubAccount(userId: string, subAccountId: string): Promise<boolean> {
    const row = this.books.get(subAccountId);
    if (!row || row.parentUserId !== userId || row.revoked) return false;
    row.revoked = true;
    return true;
  }

  async getSubAccountOwnership(subAccountId: string): Promise<{ id: string; parentUserId: string; revoked: boolean } | null> {
    const row = this.books.get(subAccountId);
    if (!row) return null;
    return { id: row.id, parentUserId: row.parentUserId, revoked: row.revoked };
  }

  async assertSubAccountOwned(userId: string, subAccountId: string | null | undefined): Promise<{ id: string; parentUserId: string }> {
    const id = typeof subAccountId === 'string' ? subAccountId.trim() : '';
    if (!id) {
      throw new AuthError(
        'Sub-account id is required — a missing id is a refusal, never a default to primary',
        'auth.sub_account_required',
      );
    }
    const row = await this.getSubAccountOwnership(id);
    if (!row || row.parentUserId !== userId) {
      throw new AuthError('Sub-account not found or not owned by caller', 'auth.sub_account_denied');
    }
    if (row.revoked) {
      throw new AuthError('Sub-account is revoked', 'auth.sub_account_revoked');
    }
    return { id: row.id, parentUserId: row.parentUserId };
  }

  async assertSubAccountTransferDoor(
    userId: string,
    fromSubAccountId: string | null | undefined,
    toSubAccountId: string | null | undefined,
  ): Promise<{ fromId: string; toId: string }> {
    const fromId = typeof fromSubAccountId === 'string' ? fromSubAccountId.trim() : '';
    const toId = typeof toSubAccountId === 'string' ? toSubAccountId.trim() : '';
    if (!fromId || !toId) {
      throw new AuthError(
        'Both from and to sub-account ids are required — a missing id is a refusal, never a default to primary',
        'auth.sub_account_required',
      );
    }
    if (fromId === toId) {
      throw new AuthError('A transfer needs two different sub-accounts', 'auth.sub_account_same');
    }
    const from = await this.assertSubAccountOwned(userId, fromId);
    const to = await this.assertSubAccountOwned(userId, toId);
    return { fromId: from.id, toId: to.id };
  }
}

type WireBody = {
  result?: { data?: unknown };
  error?: { message?: string; data?: { code?: string; httpStatus?: number } };
};

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: OWNER,
    userId: OWNER,
    sid: '44444444-4444-4444-8444-444444444444',
    scopes: ['identity:read', 'identity:write'],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

function adminHeaders(): Record<string, string> {
  return signedHeaders(
    principal({
      sub: OPERATOR,
      userId: OPERATOR,
      scopes: ['admin:write'],
    }),
  );
}

function accrualRow(): CommissionRow {
  return {
    feeEventId: FEE_EVT,
    beneficiaryId: BENE,
    payerId: PAYER,
    hop: 0,
    rate: '0.130',
    feeAmount: '100',
    commissionAmount: '13',
    asset: ASSET,
    accruedAt: new Date('2026-08-12T00:00:00.000Z'),
    sourceModule: 'identity',
  };
}

async function fundedPayoutLedger(): Promise<MemoryLedger> {
  const ledger = new MemoryLedger();
  await ledger.post(
    recipes.deposit({
      userId: PAYER,
      assetId: ASSET,
      amount: parseAmount('1000'),
      rail: 'crypto-native',
      railRef: 'promise-falsify-payout-seed',
    }),
  );
  await ledger.post(
    recipes.feeCharge({
      mode: 'asset',
      chargeId: FEE_EVT,
      userId: PAYER,
      module: 'identity',
      assetId: ASSET,
      amount: parseAmount('100'),
    }),
  );
  return ledger;
}

const bal = async (l: MemoryLedger, ref: Parameters<MemoryLedger['balance']>[0]) => formatAmount((await l.balance(ref)).amount);

function unwrapData(body: WireBody): unknown {
  const data = body.result?.data;
  if (data && typeof data === 'object' && 'json' in (data as Record<string, unknown>)) {
    return (data as { json: unknown }).json;
  }
  return data;
}

const BALANCE_KEYS = ['balance', 'available', 'hold', 'amount', 'qty'];

function assertNoInventedBalance(payload: unknown, path = '$'): void {
  if (payload === null || payload === undefined) return;
  if (Array.isArray(payload)) {
    payload.forEach((item, i) => assertNoInventedBalance(item, `${path}[${i}]`));
    return;
  }
  if (typeof payload !== 'object') return;
  for (const [key, value] of Object.entries(payload as Record<string, unknown>)) {
    expect(BALANCE_KEYS, `${path}.${key} must not invent a balance field`).not.toContain(key.toLowerCase());
    assertNoInventedBalance(value, `${path}.${key}`);
  }
}

type MoneyMountOpts = {
  accruals?: MemoryAccrualStore;
  accrualTierLaw?: typeof publishedLaw | undefined;
  ledger?: MemoryLedger;
  freeze?: FreezeService;
  programmeDepth?: number | undefined;
};

const noOneFrozen = { frozenIds: async () => new Set<string>() } as unknown as FreezeService;

async function mountDoors(auth: MemorySubAccountAuth, money: MoneyMountOpts = {}): Promise<FastifyInstance> {
  const router = createIdentityRouter(auth as unknown as AuthService, {} as RankService, {
    registrationOpen: true,
    actionApprovals: stubActionApprovals(),
    programmeDepth: 5,
    ...money,
    ledger: money.ledger && affiliatePayoutLedgerOver(money.ledger),
  });
  const app = Fastify({ logger: false });
  retainRawBody(app);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });

  app.get<{ Params: { subAccountId: string } }>('/internal/sub-accounts/:subAccountId', async (req, reply) => {
    if (
      verifyServiceHeaders(req.headers, INTERNAL_SECRET, {
        rawBody: rawBodyOf(req),
        mode: 'accept-both',
      }).service === null
    ) {
      return reply.code(401).send({ error: 'service credentials required', code: 'identity.unauthenticated' });
    }
    const row = await auth.getSubAccountOwnership(req.params.subAccountId);
    if (!row) {
      return reply.code(404).send({ error: 'sub-account not found', code: 'identity.sub_account_not_found' });
    }
    return row;
  });

  await app.ready();
  return app;
}

let books: MemorySubAccountAuth;
let app: FastifyInstance;

beforeAll(async () => {
  books = new MemorySubAccountAuth();
  app = await mountDoors(books);
}, 20_000);

beforeEach(() => {
  books.books.clear();
});

afterAll(async () => {
  await app.close();
});

async function post(
  app: FastifyInstance,
  path: string,
  input: Record<string, unknown> | undefined,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({ method: 'POST', url: `/trpc/${path}`, headers, payload: input ?? {} });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

async function get(
  app: FastifyInstance,
  path: string,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({ method: 'GET', url: `/trpc/${path}`, headers });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

describe('D26-P2-12 refuse-closed identity money doors (no invent balances)', () => {
  it('tRPC list/assertOwned/assertTransferDoor answers carry no balance field', async () => {
    const a = await books.createSubAccount(OWNER, 'from');
    const b = await books.createSubAccount(OWNER, 'to');
    const listInput = encodeURIComponent(JSON.stringify({ limit: 200 }));
    const listed = await get(app, `subAccounts.list?input=${listInput}`);
    const owned = await post(app, 'subAccounts.assertOwned', { subAccountId: a.id });
    const transfer = await post(app, 'subAccounts.assertTransferDoor', { fromSubAccountId: a.id, toSubAccountId: b.id });
    for (const answer of [listed, owned, transfer]) {
      expect(answer.statusCode).toBe(200);
      assertNoInventedBalance(unwrapData(answer.body));
    }
    expect(unwrapData(owned.body)).toEqual({ id: a.id, parentUserId: OWNER });
    expect(unwrapData(transfer.body)).toEqual({ fromId: a.id, toId: b.id });
  });

  it(
    'S2S ownership snapshot in index.ts stays fail-closed (401 / 404, no balance body)',
    async () => {
      const KNOWN = '77777777-7777-4777-8777-777777777777';
      const answer = ({ text, values }: SqlCall) =>
        /FROM sub_accounts WHERE id = /.test(text) && values[0] === KNOWN
          ? [{ id: KNOWN, parent_user_id: OWNER, revoked: false, frozen: 0 }]
          : undefined;
      const booted = (await bootIdentity({}, answer)).app;
      const url = (id: string) => `/internal/sub-accounts/${id}`;
      const signed = (id: string) =>
        booted.inject({ method: 'GET', url: url(id), headers: serviceAuthHeadersForBody('svc-trade', BOOT_INTERNAL_SECRET, '') });

      const unsigned = await booted.inject({ method: 'GET', url: url(KNOWN) });
      expect(unsigned.statusCode).toBe(401);
      expect(unsigned.json()).toMatchObject({ code: 'identity.unauthenticated' });
      const ghost = await signed(GHOST);
      expect(ghost.statusCode).toBe(404);
      expect(ghost.json()).toMatchObject({ code: 'identity.sub_account_not_found' });
      const known = await signed(KNOWN);
      expect(known.statusCode).toBe(200);
      expect(known.json()).toEqual({ id: KNOWN, parentUserId: OWNER, revoked: false });
      assertNoInventedBalance(known.json());
      await booted.close();
    },
    BOOT_TIMEOUT_MS,
  );
});


describe('D26-P2-12 public doors — cross-sub-account leak refuse', () => {


  it('subAccounts.revoke is removed over the wire and subAccounts.create refuses delegated principals', async () => {
    const mine = await books.createSubAccount(OWNER, 'keep');
    const gone = await post(app, 'subAccounts.revoke', { subAccountId: mine.id }, signedHeaders(principal({ sub: OWNER, userId: OWNER })));
    expect(gone.statusCode).toBe(404);
    expect(books.books.get(mine.id)?.revoked).toBe(false);

    const fromKey = await post(
      app,
      'subAccounts.create',
      { label: 'key-created' },
      signedHeaders(principal({ sub: OWNER, userId: OWNER, kid: 'key-1' })),
    );
    expect(fromKey.statusCode).toBe(403);
    expect(fromKey.body.error?.data?.code).toBe('FORBIDDEN');

    const fromSub = await post(
      app,
      'subAccounts.create',
      { label: 'sub-created' },
      signedHeaders(principal({ sub: OWNER, userId: OWNER, sub_account: mine.id })),
    );
    expect(fromSub.statusCode).toBe(403);
    expect(fromSub.body.error?.data?.code).toBe('FORBIDDEN');
    expect(books.books.size).toBe(1);
  });
});



describe('D26-P2-12 spine reprove — affiliates.payout money routing over wire', () => {
  let moneyApp: FastifyInstance;
  let ledger: MemoryLedger;
  let store: MemoryAccrualStore;

  beforeEach(async () => {
    ledger = await fundedPayoutLedger();
    store = new MemoryAccrualStore();
    await store.saveRows([accrualRow()]);
    moneyApp = await mountDoors(books, { accruals: store, accrualTierLaw: publishedLaw, ledger, freeze: noOneFrozen });
  });

  afterEach(async () => {
    await moneyApp.close();
  });


  it('refuses unpublished rate law over the wire — rates_unset, ledger untouched', async () => {
    const unwired = await mountDoors(books, { accruals: store, ledger });
    try {
      const { statusCode, body } = await post(unwired, 'affiliates.payout', { feeEventId: FEE_EVT }, adminHeaders());
      expect(statusCode).toBe(412);
      expect(body.error?.data?.code).toBe('PRECONDITION_FAILED');
      expect(body.error?.message).toContain('DIRECTION §8');
      expect(await bal(ledger, userAvailable(BENE, ASSET))).toBe('0');
      expect(await bal(ledger, houseFees('identity', ASSET))).toBe('100');
    } finally {
      await unwired.close();
    }
  });


  it('refuses ledger_unwired over the wire when rates are published — no silent payment', async () => {
    const noLedger = await mountDoors(books, { accruals: store, accrualTierLaw: publishedLaw, freeze: noOneFrozen });
    try {
      const { statusCode, body } = await post(noLedger, 'affiliates.payout', { feeEventId: FEE_EVT }, adminHeaders());
      expect(statusCode).toBe(412);
      expect(body.error?.data?.code).toBe('PRECONDITION_FAILED');
      expect(body.error?.message).toContain('no ledger client');
    } finally {
      await noLedger.close();
    }
  });

  it('refuses freeze_unwired over the wire when the freeze service is unset — no payment, no plan', async () => {
    const noFreeze = await mountDoors(books, { accruals: store, accrualTierLaw: publishedLaw, ledger });
    try {
      for (const input of [
        { feeEventId: FEE_EVT, approvalId: 'appr-1', operationId: 'op-1' },
        { feeEventId: FEE_EVT, dryRun: true },
      ]) {
        const { statusCode, body } = await post(noFreeze, 'affiliates.payout', input, adminHeaders());
        expect(statusCode).toBe(412);
        expect(body.error?.data?.code).toBe('PRECONDITION_FAILED');
        expect(body.error?.message).toContain('no freeze service');
      }
      expect(await bal(ledger, userAvailable(BENE, ASSET))).toBe('0');
      expect(await bal(ledger, houseFees('identity', ASSET))).toBe('100');
    } finally {
      await noFreeze.close();
    }
  });

  it('dryRun over the wire plans without posting and invents no balance fields', async () => {
    const { statusCode, body } = await post(moneyApp, 'affiliates.payout', { feeEventId: FEE_EVT, dryRun: true }, adminHeaders());
    expect(statusCode).toBe(200);
    const data = unwrapData(body) as Record<string, unknown>;
    expect(data.posted).toBe(false);
    expect(data.totalCommission).toBe('13');
    assertNoInventedBalance(data);
    expect(await bal(ledger, userAvailable(BENE, ASSET))).toBe('0');
    expect(await bal(ledger, houseFees('identity', ASSET))).toBe('100');
    expect(await bal(ledger, rewardsEngine(ASSET))).toBe('0');
  });

  it('payout over the wire without confirmOperatorId refuses and moves nothing', async () => {
    const { statusCode, body } = await post(moneyApp, 'affiliates.payout', { feeEventId: FEE_EVT }, adminHeaders());
    expect(statusCode).toBe(412);
    expect(body.error?.data?.code).toBe('PRECONDITION_FAILED');
    expect(body.error?.message).toMatch(/typed-in second name|approvalId/);
    expect(await bal(ledger, userAvailable(BENE, ASSET))).toBe('0');
    expect(await bal(ledger, houseFees('identity', ASSET))).toBe('100');
  });

  it('payout over the wire posts once; retry leaves balances unchanged', async () => {
    const first = await post(
      moneyApp,
      'affiliates.payout',
      { feeEventId: FEE_EVT, approvalId: 'appr-1', operationId: 'op-1' },
      adminHeaders(),
    );
    const second = await post(
      moneyApp,
      'affiliates.payout',
      { feeEventId: FEE_EVT, approvalId: 'appr-1', operationId: 'op-1' },
      adminHeaders(),
    );
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    const firstData = unwrapData(first.body) as { posted: boolean; idempotencyKeys: string[] };
    const secondData = unwrapData(second.body) as { idempotencyKeys: string[] };
    expect(firstData.posted).toBe(true);
    expect(secondData.idempotencyKeys).toEqual(firstData.idempotencyKeys);
    assertNoInventedBalance(firstData);
    expect(await bal(ledger, userAvailable(BENE, ASSET))).toBe('13');
    expect(await bal(ledger, houseFees('identity', ASSET))).toBe('87');
    expect(await bal(ledger, rewardsEngine(ASSET))).toBe('0');
  });
});
