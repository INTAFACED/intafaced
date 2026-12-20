import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRPCError } from '@trpc/server';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { CAMPAIGNS_OPS_POT_APPROVE, CAMPAIGNS_OPS_POT_REQUEST } from '@intafaced/contracts/campaigns-pot-procedures';
import { CampaignsError } from '../codes.js';
import { createCampaignsRouter, type CampaignServices } from '../router.js';
import { TaskService } from '../tasks.js';

// The reward pot an operator funds and the reward records they read (J-campaigns-02, CM-payouts-ledger-02), mounted from
// their records. The service logic behind them is proven against Postgres in tasks.pg.test.ts; the wire replay holds
// their answers to anonymous, unscoped and out-of-region callers.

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
const VALID_REQUEST = { reference: 'TEST-pot-1', sourceModule: 'builder' as const, asset: 'USDC', amount: '25.5' };

function routerWith(tasks: Partial<Record<keyof TaskService, unknown>>) {
  return createCampaignsRouter({ tasks: tasks as unknown as TaskService } as unknown as CampaignServices);
}

async function refusalOf(call: Promise<unknown>): Promise<TRPCError> {
  const err = await call.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(TRPCError);
  return err as TRPCError;
}

beforeEach(() => vi.stubEnv('PROCEDURE_REFUSALS_STRICT', '1'));
afterEach(() => vi.unstubAllEnvs());

describe('ops.pot and ops.payouts.list, mounted from their records', () => {
  // Catches: a handler that takes the actor from the input, so one founder asks for and approves the same funding by naming
  // someone else, and the second-person rule on moving money into the reward pot is gone; the schema types the input but
  // cannot say where the actor comes from, and tasks.pg.test.ts calls the service with the actor already chosen.
  it('names the signed caller as the actor of a request and an approval, and refuses an actor in the input', async () => {
    const requestFunding = vi.fn(async () => FUNDING);
    const approveFunding = vi.fn(async () => ({ ...FUNDING, state: 'posted' as const, approvedBy: 'b', ledgerTxId: 'tx-1' }));
    const api = routerWith({ requestFunding, approveFunding }).createCaller(caller());

    await api.ops.pot.request(VALID_REQUEST);
    expect(requestFunding).toHaveBeenCalledWith({ ...VALID_REQUEST, actor: FOUNDER_A });
    await api.ops.pot.approve({ reference: 'TEST-pot-1' });
    expect(approveFunding).toHaveBeenCalledWith({ reference: 'TEST-pot-1', actor: FOUNDER_A });

    requestFunding.mockClear();
    approveFunding.mockClear();
    expect((await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, actor: 'someone-else' } as never))).code).toBe('BAD_REQUEST');
    expect((await refusalOf(api.ops.pot.approve({ reference: 'TEST-pot-1', actor: 'someone-else' } as never))).code).toBe('BAD_REQUEST');
    expect(requestFunding).not.toHaveBeenCalled();
    expect(approveFunding).not.toHaveBeenCalled();
  });

  // Catches: a record that leaves out the requireOpsMfa check, so a founder session without a second factor funds the
  // reward pot or reads every customer's reward records; the record's types accept an access with no check, and the wire
  // replay's callers all carry a second factor.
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

  // Catches: a refusal svc-campaigns throws on the pot (a taken reference, the same founder approving, the ledger not
  // connected) that the record leaves out or gives another status, so the caller gets a bare 500 or the wrong code; the
  // record compiles with any subset of codes, and the wire replay reaches none of these refusals.
  it('sends every refusal the pot records declare to the caller typed, with the declared status', async () => {
    for (const record of [CAMPAIGNS_OPS_POT_REQUEST, CAMPAIGNS_OPS_POT_APPROVE]) {
      const codes = Object.keys(record.refusals);
      expect(codes.length).toBeGreaterThan(0);
      for (const code of codes) {
        const fail = async () => {
          throw new CampaignsError(code as never, `TEST ${code}`);
        };
        const api = routerWith({ requestFunding: fail, approveFunding: fail }).createCaller(caller());
        const call =
          record === CAMPAIGNS_OPS_POT_REQUEST ? api.ops.pot.request(VALID_REQUEST) : api.ops.pot.approve({ reference: 'TEST-pot-1' });
        const err = await refusalOf(call);
        expect(err.code, `${record.name} ${code}`).toBe(record.refusals[code]);
        expect(err.message).toContain(`[${code}]`);
      }
    }
  });
});

describe('ops.pot.request through the real TaskService', () => {
  // Catches: a pot amount that a schema change (a coerce, or a string-or-number union) lets through as a JSON number and
  // into the ledger post, against floor 2; tasks.pg.test.ts calls the service directly and never meets the schema.
  it('refuses an amount sent as a JSON number with campaigns.number_on_wire, before the database', async () => {
    const sql = new Proxy(() => {}, {
      get: () => {
        throw new Error('the database was reached');
      },
      apply: () => {
        throw new Error('the database was reached');
      },
    });
    const tasks = new TaskService({
      sql: sql as never,
      participants: {} as never,
      saga: null,
      markets: null,
      timeZone: () => null,
      rollbackWindowSeconds: null,
    });
    const api = createCampaignsRouter({ tasks } as unknown as CampaignServices).createCaller(caller());
    for (const amount of [25.5, 0, 1e21]) {
      const err = await refusalOf(api.ops.pot.request({ ...VALID_REQUEST, amount }));
      expect(err.code).toBe('BAD_REQUEST');
      expect(err.message).toContain('[campaigns.number_on_wire]');
    }
  });
});
