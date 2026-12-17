import { describe, expect, it } from 'vitest';
import { fakeMarket } from './public-rest.js';
import { type AuthorityEvidence, type MarketAdmissionDossier } from '@intafaced/exchange-contract';
import { marketLifecyclePublicationSchema, SqlMarketLifecycleAuthority } from './market-lifecycle.js';

const ready = (ref: string) => ({ status: 'READY' as const, evidenceRefs: [ref] });

function dossier(marketId: string): MarketAdmissionDossier {
  return {
    dossierId: `dossier:${marketId}`,
    marketId,
    ruleVersion: 'rules:v1',
    instrumentVersion: 'instrument:v1',
    legalEntityAndJurisdiction: ready('legal'),
    counterpartyRole: ready('counterparty'),
    deterministicSettlement: ready('settlement'),
    custodyAndTransferSupport: ready('custody'),
    oracleIndexAndDisruption: ready('oracle'),
    liquidityAndMarketQuality: ready('liquidity'),
    surveillanceAndRetention: ready('surveillance'),
    riskAndLimits: ready('risk'),
    operationsAndIncidentOwner: ready('operations'),
    windDownAndResiduals: ready('winddown'),
    approvedAt: '2026-08-24T12:00:00.000Z',
    approvalRefs: ['approval'],
  };
}

const authority: AuthorityEvidence = {
  decision: 'AUTHORIZED',
  reasonCode: null,
  legalOwnerId: 'owner',
  accountId: 'account',
  subAccountId: 'subaccount',
  actorId: 'actor',
  origin: 'OPERATOR',
  sessionId: 'session',
  credentialId: null,
  grantId: 'grant',
  grantVersion: 'grant:v1',
  mandateId: 'mandate',
  decidedAt: '2026-08-24T12:00:00.000Z',
  freshnessAt: '2026-08-24T12:00:00.000Z',
};

function publication(marketId: string) {
  return marketLifecyclePublicationSchema.parse({
    marketId,
    idempotencyKey: 'publish:1',
    causalPredecessorId: null,
    authoritySubject: authority.actorId,
    authorityScope: `market:${marketId}:place`,
    ruleVersion: 'rules:v1',
    instrumentVersion: 'instrument:v1',
    observedAt: '2026-08-24T12:00:00.000Z',
    effectiveAt: '2026-08-24T12:00:00.000Z',
    expiresAt: '2026-08-24T12:05:00.000Z',
    authority,
    dossier: dossier(marketId),
  });
}

function fakeSql(row: unknown) {
  return ((strings: TemplateStringsArray) =>
    strings.join('').includes('SELECT publication')
      ? Promise.resolve(row == null ? [] : [{ publication: row }])
      : Promise.resolve([])) as never;
}

describe('svc-trade PX-S01 lifecycle authority', () => {
  it('opens a paper option with no book in matching while any plane is on, and no live option (#12722)', async () => {
    const paper = fakeMarket({ id: 'market-sql-paper-option', kind: 'options', paper: true });
    const down = {
      listMarkets: async () => {
        throw new Error('matching down');
      },
    } as never;
    const state = async (market: typeof paper, futuresEnabled: boolean) =>
      (
        await new SqlMarketLifecycleAuthority(fakeSql(publication(market.id)), down, { spotEnabled: false, futuresEnabled }).snapshot(
          market,
          { now: '2026-08-24T12:01:00.000Z' },
        )
      ).reasonCode;
    expect(await state(paper, true)).toBe('trade.lifecycle.ready');
    expect(await state(paper, false)).toBe('trade.product_disabled');
    expect(await state({ ...paper, paper: false }, true)).toBe('trade.product_disabled');
  });
});
