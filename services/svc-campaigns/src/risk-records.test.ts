import { describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { type Principal, type Scope } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import type { RiskSignalInput } from '@intafaced/contracts/campaigns-risk';
import { CampaignsError } from './codes.js';
import { createCampaignsRouter, type CampaignServices } from './router.js';
import { RiskService } from './risk.js';
import type { CampaignsLedger } from './ledger-client.js';
import { partial } from '@intafaced/service-kit/testing';

process.env.PROCEDURE_REFUSALS_STRICT = '1';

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

type Calls = { appeal: Array<{ accountId: string; text: string }>; signal: Array<[RiskSignalInput, string]> };

function fakeRisk(appeal?: RiskService['appeal']) {
  const calls: Calls = { appeal: [], signal: [] };
  const risk = partial<RiskService>({
    appeal:
      appeal ??
      (async (input: { accountId: string; text: string }) => {
        calls.appeal.push(input);
        return { flagged: true, revokedAt: null, appealUntil: null, appeal: null };
      }),
    recordSignal: async (input: RiskSignalInput, actor: string) => {
      calls.signal.push([input, actor]);
      return { recorded: input.accountIds.map((accountId) => ({ accountId, created: true })) };
    },
  });
  return { risk, calls };
}

function callerWith(risk: RiskService, scopes: readonly Scope[], mfa = true) {
  return createCampaignsRouter(partial<CampaignServices>({ risk })).createCaller(contextFor(scopes, mfa) as never);
}

const SIGNAL: RiskSignalInput = { kind: 'device', subject: 'device:abc123', accountIds: [ME, SOMEONE_ELSE] };
const APPEAL_TEXT = 'TEST I hold one account and one phone.';

describe('the risk records a customer and an operator call (J-campaigns-18)', () => {
  // Catches: an appeal filed against another person's revocation by naming their account in the input; the schema strips
  // unknown keys silently and the wire replay sends no such input, so only a call through the mounted record shows whose case is touched.
  it('an appeal is filed for the signed-in account only: an account id in the input is never used (#5)', async () => {
    const { risk, calls } = fakeRisk();
    await callerWith(risk, ['campaigns:write']).risk.appeal({ text: APPEAL_TEXT, accountId: SOMEONE_ELSE } as never);
    expect(calls.appeal).toEqual([{ accountId: ME, text: APPEAL_TEXT }]);
  });

  // Catches: a refusal the appeal can give that its record does not declare, or declares with another status; under
  // PROCEDURE_REFUSALS_STRICT the mount throws for it, and neither the samples nor the wire replay reach the service's refusals.
  it('an appeal the service refuses keeps its declared code and status (#5)', async () => {
    for (const [code, status] of [
      ['campaigns.appeal_window_closed', 'CONFLICT'],
      ['campaigns.appeal_not_open', 'CONFLICT'],
    ] as const) {
      const { risk } = fakeRisk(async () => {
        throw new CampaignsError(code, 'refused');
      });
      await expect(callerWith(risk, ['campaigns:write']).risk.appeal({ text: APPEAL_TEXT })).rejects.toMatchObject({
        code: status,
        message: expect.stringContaining(`[${code}]`),
      });
    }
  });

  // Catches: a risk signal recorded by an operator without a second factor, or under someone else's name; the record's
  // access names only the scope, the MFA check lives in the handler, and the wire replay's ops callers all carry MFA.
  it('recording a signal needs a second factor, and the operator is recorded as its author (#1)', async () => {
    const { risk, calls } = fakeRisk();
    await expect(callerWith(risk, ['campaigns:ops'], false).ops.risk.signal(SIGNAL)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(calls.signal).toEqual([]);
    await callerWith(risk, ['campaigns:ops']).ops.risk.signal(SIGNAL);
    expect(calls.signal).toEqual([[SIGNAL, ME]]);
  });
});

describe('a revocation refuses before it touches a row (#4)', () => {
  const untouched = partial<postgres.Sql>({});
  const ledger = partial<CampaignsLedger>({
    postRecipe: () => {
      throw new Error('the ledger was asked');
    },
  });

  // Catches: a revocation that flags the account and opens its appeal window while the owner's appeal window is blank or
  // the ledger is unwired, leaving owed rewards half cancelled; the Postgres suite runs only where a database is given.
  it('a blank appeal window or an unwired ledger refuses with its typed code', async () => {
    const blankWindow = new RiskService({ sql: untouched, ledger, participants: null, threshold: 2, appealWindowSeconds: null });
    await expect(blankWindow.revoke({ accountId: SOMEONE_ELSE, reason: 'TEST shared device', actor: 'operator-a' })).rejects.toMatchObject({
      code: 'campaigns.appeal_window_unset',
    });
    const noLedger = new RiskService({ sql: untouched, ledger: null, participants: null, threshold: 2, appealWindowSeconds: 86_400 });
    await expect(noLedger.revoke({ accountId: SOMEONE_ELSE, reason: 'TEST shared device', actor: 'operator-a' })).rejects.toMatchObject({
      code: 'campaigns.reward_saga_unwired',
    });
  });
});
