import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import {
  CAMPAIGNS_OPS_PAYOUTS_LIST,
  CAMPAIGNS_OPS_POT_APPROVE,
  CAMPAIGNS_OPS_POT_LIST,
  CAMPAIGNS_OPS_POT_REQUEST,
} from '@intafaced/contracts/campaigns-pot-procedures';
import { UndeclaredRefusalError } from '@intafaced/contracts/procedure-mount';
import { CampaignsError } from '../codes.js';
import { createCampaignsRouter, type CampaignServices } from '../router.js';
import { TaskService } from '../tasks.js';

// The reward pot and the reward records an operator reads (J-campaigns-02, CM-payouts-ledger-02), mounted from their
// records: who may call, every refusal each record declares reaching the caller with its declared status, and a refusal
// it does not declare failing loudly. The service logic behind them is proven against Postgres in tasks.pg.test.ts.

const SECRET = 'a-campaigns-pot-mount-test-edge-secret-long';
const FOUNDER_A = '11111111-1111-4111-8111-111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-campaigns' });

function caller(over: Partial<Principal> = {}) {
  const principal = {
    sub: FOUNDER_A,
    userId: FOUNDER_A,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['campaigns:ops'],
    tier: 'full',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
    ...over,
  } as Principal;
  const raw = encodePrincipal(principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-pot',
  });
}

const FUNDING = {
  reference: 'TEST-pot-1',
  sourceModule: 'builder' as const,
  asset: 'USDC',
  amount: '25.5',
  state: 'requested' as const,
  reason: null,
  requestedBy: FOUNDER_A,
  approvedBy: null,
  ledgerTxId: null,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
};

function routerWith(tasks: Partial<Record<keyof TaskService, unknown>>) {
  const services = { tasks: tasks as unknown as TaskService } as unknown as CampaignServices;
  return createCampaignsRouter(services);
}

/** A TaskService whose database must never be reached: every refusal these tests expect comes before it. */
function noDatabaseTasks() {
  const sql = new Proxy(() => {}, {
    get: () => {
      throw new Error('the database was reached');
    },
    apply: () => {
      throw new Error('the database was reached');
    },
  });
  return new TaskService({
    sql: sql as never,
    participants: {} as never,
    saga: null,
    markets: null,
    timeZone: () => null,
    rollbackWindowSeconds: null,
  });
}

async function refusalOf(call: Promise<unknown>): Promise<TRPCError> {
  const err = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(TRPCError);
  return err as TRPCError;
}

const VALID_REQUEST = { reference: 'TEST-pot-1', sourceModule: 'builder' as const, asset: 'USDC', amount: '25.5' };

beforeEach(() => vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1'));
afterEach(() => vi.unstubAllEnvs());

describe('ops.pot and ops.payouts.list are mounted from their records', () => {
  it('serves each call to a founder with a second factor, passing the caller as the actor, never the input', async () => {
    const requestFunding = vi.fn(async () => FUNDING);
    const approveFunding = vi.fn(async () => ({ ...FUNDING, state: 'posted' as const, approvedBy: 'b', ledgerTxId: 'tx-1' }));
    const fundings = vi.fn(async () => [FUNDING]);
    const payoutRecords = vi.fn(async () => ({ records: [] }));
    const api = routerWith({ requestFunding, approveFunding, fundings, payoutRecords }).createCaller(caller());

    await expect(api.ops.pot.request(VALID_REQUEST)).resolves.toEqual(FUNDING);
    expect(requestFunding).toHaveBeenCalledWith({ ...VALID_REQUEST, actor: FOUNDER_A });
    await expect(api.ops.pot.approve({ reference: 'TEST-pot-1' })).resolves.toMatchObject({ state: 'posted' });
    expect(approveFunding).toHaveBeenCalledWith({ reference: 'TEST-pot-1', actor: FOUNDER_A });
    await expect(api.ops.pot.list()).resolves.toEqual([FUNDING]);
    await expect(api.ops.payouts.list({ campaignId: 'c-1' })).resolves.toEqual({ records: [] });
    expect(payoutRecords).toHaveBeenCalledWith({ campaignId: 'c-1' });
  });

  it('refuses a caller who names an actor of their own: the second person is always the signed caller', async () => {
    const requestFunding = vi.fn();
    const approveFunding = vi.fn();
    const api = routerWith({ requestFunding, approveFunding }).createCaller(caller());
    expect((await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, actor: 'someone-else' } as never))).code).toBe('BAD_REQUEST');
    expect((await refusalOf(api.ops.pot.approve({ reference: 'TEST-pot-1', actor: 'someone-else' } as never))).code).toBe('BAD_REQUEST');
    expect(requestFunding).not.toHaveBeenCalled();
    expect(approveFunding).not.toHaveBeenCalled();
  });

  it('refuses a founder without a second factor before the input is read or the service is reached', async () => {
    const spies = { requestFunding: vi.fn(), approveFunding: vi.fn(), fundings: vi.fn(), payoutRecords: vi.fn() };
    const api = routerWith(spies).createCaller(caller({ mfa: false }));
    for (const call of [
      api.ops.pot.request({} as never),
      api.ops.pot.approve({} as never),
      api.ops.pot.list(),
      api.ops.payouts.list({ campaignId: '' }),
    ]) {
      expect((await refusalOf(call)).code).toBe('FORBIDDEN');
    }
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
  });

  it('refuses a caller without the campaigns:ops scope', async () => {
    const fundings = vi.fn();
    const api = routerWith({ fundings }).createCaller(caller({ scopes: ['campaigns:read', 'campaigns:write'] as Principal['scopes'] }));
    expect((await refusalOf(api.ops.pot.list())).code).toBe('FORBIDDEN');
    expect(fundings).not.toHaveBeenCalled();
  });

  it.each([
    ['ops.pot.request', CAMPAIGNS_OPS_POT_REQUEST],
    ['ops.pot.approve', CAMPAIGNS_OPS_POT_APPROVE],
  ] as const)('%s: every refusal its record declares reaches the caller typed, with the declared status', async (path, record) => {
    const codes = Object.keys(record.refusals);
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      const fail = async () => {
        throw new CampaignsError(code as never, `TEST ${code}`);
      };
      const api = routerWith({ requestFunding: fail, approveFunding: fail }).createCaller(caller());
      const call = path === 'ops.pot.request' ? api.ops.pot.request(VALID_REQUEST) : api.ops.pot.approve({ reference: 'TEST-pot-1' });
      const err = await refusalOf(call);
      expect(err.code, code).toBe(record.refusals[code]);
      expect(err.message).toContain(`[${code}]`);
    }
  });

  it.each([
    ['ops.pot.list', CAMPAIGNS_OPS_POT_LIST],
    ['ops.payouts.list', CAMPAIGNS_OPS_PAYOUTS_LIST],
  ] as const)(
    '%s declares no refusal, and one thrown anyway fails loudly instead of reaching the caller as typed',
    async (path, record) => {
      expect(record.refusals).toEqual({});
      const fail = async () => {
        throw new CampaignsError('campaign.unknown', 'TEST undeclared');
      };
      const api = routerWith({ fundings: fail, payoutRecords: fail }).createCaller(caller());
      const err = await refusalOf(path === 'ops.pot.list' ? api.ops.pot.list() : api.ops.payouts.list({}));
      expect(err.code).toBe('INTERNAL_SERVER_ERROR');
      expect(err.cause).toBeInstanceOf(UndeclaredRefusalError);
    },
  );
});

describe('ops.pot through the real TaskService: the refusals that come before the database', () => {
  it('refuses an amount sent as a JSON number with campaigns.number_on_wire: money never travels as a number', async () => {
    const api = createCampaignsRouter({ tasks: noDatabaseTasks() } as unknown as CampaignServices).createCaller(caller());
    for (const amount of [25.5, 0, 1e21]) {
      const err = await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, amount }));
      expect(err.code).toBe('BAD_REQUEST');
      expect(err.message).toContain('[campaigns.number_on_wire]');
    }
  });

  it('refuses a blank, zero, negative or malformed amount, and an asset that is not a symbol, with campaigns.budget_unset', async () => {
    const api = createCampaignsRouter({ tasks: noDatabaseTasks() } as unknown as CampaignServices).createCaller(caller());
    for (const amount of [null, '', '  ', '0', '0.000', '-5', '1e3', '1,5', 'ten', true, ['5'], { value: '5' }]) {
      const err = await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, amount }));
      expect(err.code, JSON.stringify(amount)).toBe('PRECONDITION_FAILED');
      expect(err.message).toContain('[campaigns.budget_unset]');
    }
    const err = await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, asset: 'US$' }));
    expect(err.message).toContain('[campaigns.budget_unset]');
  });

  it('refuses a missing amount at the schema, as before the call had a record', async () => {
    const api = createCampaignsRouter({ tasks: noDatabaseTasks() } as unknown as CampaignServices).createCaller(caller());
    const { amount: _left, ...noAmount } = VALID_REQUEST;
    const err = await refusalOf(api.ops.pot.request(noAmount as never));
    expect(err.code).toBe('BAD_REQUEST');
    expect(err.message).toContain('nonoptional');
  });

  it('refuses an approval with campaigns.reward_saga_unwired when the ledger is not connected: nothing is posted or recorded', async () => {
    const api = createCampaignsRouter({ tasks: noDatabaseTasks() } as unknown as CampaignServices).createCaller(caller());
    const err = await refusalOf(api.ops.pot.approve({ reference: 'TEST-pot-1' }));
    expect(err.code).toBe('PRECONDITION_FAILED');
    expect(err.message).toContain('[campaigns.reward_saga_unwired]');
  });
});
