import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { type Principal, type Scope } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { MyRiskCase, RiskSignalInput } from '@intafaced/contracts/campaigns-risk';
import { CampaignsError } from './codes.js';
import { createCampaignsRouter, type CampaignServices } from './router.js';
import { RiskService } from './risk.js';
import type { CampaignsLedger } from './ledger-client.js';
import { partial } from '@intafaced/service-kit/testing';

const SECRET = 'a-campaigns-risk-records-edge-secret-long-enough';
const INTERNAL = 'a-campaigns-risk-records-internal-secret-long-enough';
const ME = '11111111-1111-4111-8111-111111111111';
const SOMEONE_ELSE = '22222222-2222-4222-8222-222222222222';
const edge = createEdgeContext({ secret: SECRET, serviceName: 'svc-campaigns', internalSecret: INTERNAL });

function contextFor(scopes: readonly Scope[], mfa: boolean) {
  const principal = {
    sub: ME,
    userId: ME,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes,
    tier: 'full',
    mfa,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  } as Principal;
  const raw = encodePrincipal(principal);
  const headers = {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
  return { ...edge({ headers } as never), sourceAddress: null };
}

type Calls = { appeal: Array<{ accountId: string; text: string }>; mine: string[]; signal: Array<[RiskSignalInput, string]> };

const NOTHING_OPEN: MyRiskCase = { flagged: false, revokedAt: null, appealUntil: null, appeal: null };

function fakeRisk(overrides: Partial<Pick<RiskService, 'appeal' | 'mine' | 'recordSignal'>> = {}) {
  const calls: Calls = { appeal: [], mine: [], signal: [] };
  const risk = partial<RiskService>({
    mine: async (accountId: string) => {
      calls.mine.push(accountId);
      return NOTHING_OPEN;
    },
    appeal: async (input: { accountId: string; text: string }) => {
      calls.appeal.push(input);
      return {
        flagged: true,
        revokedAt: '2026-12-01T00:00:00.000Z',
        appealUntil: '2026-12-08T00:00:00.000Z',
        appeal: {
          filedAt: '2026-12-02T00:00:00.000Z',
          text: input.text,
          decidedBy: null,
          outcome: null,
          decisionReason: null,
          decidedAt: null,
        },
      };
    },
    recordSignal: async (input: RiskSignalInput, actor: string) => {
      calls.signal.push([input, actor]);
      return { recorded: input.accountIds.map((accountId) => ({ accountId, created: true })) };
    },
    ...overrides,
  });
  return { risk, calls };
}

function callerWith(risk: RiskService | undefined, scopes: readonly Scope[], mfa = true) {
  const services = partial<CampaignServices>(risk ? { risk } : {});
  return createCampaignsRouter(services).createCaller(contextFor(scopes, mfa) as never);
}

const SIGNAL: RiskSignalInput = { kind: 'device', subject: 'device:abc123', accountIds: [ME, SOMEONE_ELSE] };
const APPEAL_TEXT = 'TEST I hold one account and one phone.';

describe('the risk records a customer and an operator call (J-campaigns-18)', () => {
  it('an appeal is filed for the signed-in account only: an account id in the input is never used (#5)', async () => {
    const { risk, calls } = fakeRisk();
    const me = callerWith(risk, ['campaigns:write']);
    const filed = await me.risk.appeal({ text: APPEAL_TEXT, accountId: SOMEONE_ELSE } as never);
    expect(calls.appeal).toEqual([{ accountId: ME, text: APPEAL_TEXT }]);
    expect(filed.appeal?.text).toBe(APPEAL_TEXT);
  });

  it('a customer reads only their own case (#5)', async () => {
    const { risk, calls } = fakeRisk();
    expect(await callerWith(risk, ['campaigns:read']).risk.mine()).toEqual(NOTHING_OPEN);
    expect(calls.mine).toEqual([ME]);
  });

  it('an appeal the service refuses keeps its typed code and status (#5)', async () => {
    for (const [code, status] of [
      ['campaigns.appeal_window_closed', 'CONFLICT'],
      ['campaigns.appeal_not_open', 'CONFLICT'],
    ] as const) {
      const { risk } = fakeRisk({
        appeal: async () => {
          throw new CampaignsError(code, 'refused');
        },
      });
      await expect(callerWith(risk, ['campaigns:write']).risk.appeal({ text: APPEAL_TEXT })).rejects.toMatchObject({
        code: status,
        message: expect.stringContaining(`[${code}]`),
      });
    }
  });

  it('an appeal outside the text bounds is refused before the service is asked (#5)', async () => {
    const { risk, calls } = fakeRisk();
    const me = callerWith(risk, ['campaigns:write']);
    await expect(me.risk.appeal({ text: 'too short' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(me.risk.appeal({ text: 'x'.repeat(2001) })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(calls.appeal).toEqual([]);
  });

  it('an appeal needs campaigns:write and reading a case needs campaigns:read', async () => {
    const { risk, calls } = fakeRisk();
    await expect(callerWith(risk, ['campaigns:read']).risk.appeal({ text: APPEAL_TEXT })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(callerWith(risk, []).risk.mine()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls).toEqual({ appeal: [], mine: [], signal: [] });
  });

  it('an operator records a shared-device signal as themselves (#1)', async () => {
    const { risk, calls } = fakeRisk();
    const result = await callerWith(risk, ['campaigns:ops']).ops.risk.signal(SIGNAL);
    expect(calls.signal).toEqual([[SIGNAL, ME]]);
    expect(result.recorded.map((r) => r.accountId)).toEqual([ME, SOMEONE_ELSE]);
  });

  it('recording a signal needs campaigns:ops and a second factor; nothing is stored otherwise (#1)', async () => {
    const { risk, calls } = fakeRisk();
    await expect(callerWith(risk, ['campaigns:ops'], false).ops.risk.signal(SIGNAL)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(callerWith(risk, ['campaigns:read', 'campaigns:write']).ops.risk.signal(SIGNAL)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    expect(calls.signal).toEqual([]);
  });

  it('a signal of an unknown kind, with no account or a loose subject is refused before anything is stored (#1)', async () => {
    const { risk, calls } = fakeRisk();
    const ops = callerWith(risk, ['campaigns:ops']).ops.risk;
    await expect(ops.signal({ ...SIGNAL, kind: 'login_country' } as never)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(ops.signal({ ...SIGNAL, accountIds: [] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(ops.signal({ ...SIGNAL, subject: 'a b' })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    await expect(ops.signal({ ...SIGNAL, accountIds: ['not-a-uuid'] })).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    expect(calls.signal).toEqual([]);
  });

  it('with the risk review unwired each record refuses with campaigns.store_unwired, never an empty case', async () => {
    const want = { code: 'PRECONDITION_FAILED', message: expect.stringContaining('[campaigns.store_unwired]') };
    await expect(callerWith(undefined, ['campaigns:read']).risk.mine()).rejects.toMatchObject(want);
    await expect(callerWith(undefined, ['campaigns:write']).risk.appeal({ text: APPEAL_TEXT })).rejects.toMatchObject(want);
    await expect(callerWith(undefined, ['campaigns:ops']).ops.risk.signal(SIGNAL)).rejects.toMatchObject(want);
  });
});

describe('a revocation refuses before it touches a row (#4)', () => {
  const untouched = partial<postgres.Sql>({});
  const ledger = partial<CampaignsLedger>({
    postRecipe: () => {
      throw new Error('the ledger was asked');
    },
  });

  it('a blank appeal window refuses with campaigns.appeal_window_unset', async () => {
    const risk = new RiskService({ sql: untouched, ledger, participants: null, threshold: 2, appealWindowSeconds: null });
    await expect(risk.revoke({ accountId: SOMEONE_ELSE, reason: 'TEST shared device', actor: 'operator-a' })).rejects.toMatchObject({
      code: 'campaigns.appeal_window_unset',
    });
  });

  it('an unwired ledger refuses with campaigns.reward_saga_unwired', async () => {
    const risk = new RiskService({ sql: untouched, ledger: null, participants: null, threshold: 2, appealWindowSeconds: 86_400 });
    await expect(risk.revoke({ accountId: SOMEONE_ELSE, reason: 'TEST shared device', actor: 'operator-a' })).rejects.toMatchObject({
      code: 'campaigns.reward_saga_unwired',
    });
  });
});
