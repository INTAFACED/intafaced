import { describe, expect, it } from 'vitest';
import { fakeMarket } from './public-rest.js';
import {
  marketLifecycleStateSchema,
  type AuthorityEvidence,
  type MarketAdmissionDossier,
  type MarketLifecycleState,
  type MarketTransitionRecord,
} from '@intafaced/exchange-contract';
import { deriveMarketLifecycleSnapshot, decideMarketAction, marketLifecyclePublicationSchema, SqlMarketLifecycleAuthority } from './market-lifecycle.js';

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

function readyEvidence(marketId: string) {
  return {
    dossier: dossier(marketId),
    authority,
    readiness: { schedule: ready('schedule'), risk: ready('risk-live'), matching: ready('matching') },
  };
}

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




  it('lets a pending market with ready admission cancel a resting order and refuses a new place', () => {
    const market = fakeMarket({ id: 'market-pending', status: 'pending' });
    const snapshot = deriveMarketLifecycleSnapshot(market, {
      now: '2026-08-24T12:01:00.000Z',
      evidence: readyEvidence(market.id),
    });
    expect(snapshot.state).toBe('PRELAUNCH');
    expect(snapshot.allowedActions).toEqual(['CANCEL']);
    expect(decideMarketAction(snapshot, 'CANCEL')).toMatchObject({ decision: 'ELIGIBLE', reasonCode: null });
    expect(decideMarketAction(snapshot, 'PLACE')).toMatchObject({ decision: 'REFUSED', state: 'PRELAUNCH' });
  });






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

function appliedTransition(marketId: string, state: MarketLifecycleState): MarketTransitionRecord {
  return {
    transitionId: `transition:${marketId}:${state}`,
    idempotencyKey: `${marketId}:${state}`,
    marketId,
    expectedState: 'OPEN',
    expectedRuleVersion: 'rules:v1',
    requestedState: state,
    resolvedState: state,
    reasonCategory: 'TECHNICAL',
    reasonCode: `trade.market_${state.toLowerCase()}`,
    actorId: 'actor-secret',
    authorityRef: 'grant',
    approvalRefs: [],
    requestedAt: '2026-08-24T12:00:00.000Z',
    effectiveAt: '2026-08-24T12:00:00.000Z',
    expiresAt: null,
    recoveryEvidenceRefs: [],
    outcome: { outcome: 'APPLIED', appliedTargets: ['market'], unresolvedTargets: [] },
  };
}


describe('named lifecycle state is the stored transition, not open-or-not', () => {
  it('keeps every applied state on an active listing and leaves the actor off the snapshot', () => {
    for (const state of marketLifecycleStateSchema.options) {
      const market = fakeMarket({ id: `market-${state}`, status: 'active' });
      const snapshot = deriveMarketLifecycleSnapshot(market, {
        now: '2026-08-24T12:01:00.000Z',
        evidence: { ...readyEvidence(market.id), transition: appliedTransition(market.id, state) },
      });
      expect(snapshot.state).toBe(state);
      expect(snapshot).not.toHaveProperty('actorId');
      expect(snapshot).not.toHaveProperty('operator');
      expect(snapshot).not.toHaveProperty('note');
      expect(JSON.stringify(snapshot)).not.toContain('actor-secret');
      if (state !== 'OPEN') expect(snapshot.reasonCode).toBe(`trade.market_${state.toLowerCase()}`);
    }
  });

  it('lets a listing halt win over a stored OPEN', () => {
    const market = fakeMarket({ id: 'market-halt-wins', status: 'halted' });
    const snapshot = deriveMarketLifecycleSnapshot(market, {
      now: '2026-08-24T12:01:00.000Z',
      evidence: { ...readyEvidence(market.id), transition: appliedTransition(market.id, 'OPEN') },
    });
    expect(snapshot.state).toBe('HALTED');
  });


  it('loads the stored transition through the SQL authority', async () => {
    const market = fakeMarket({ id: 'market-sql-post-only' });
    const transition = appliedTransition(market.id, 'POST_ONLY');
    const sql = ((strings: TemplateStringsArray) => {
      const query = strings.join('');
      if (query.includes('SELECT transition')) return Promise.resolve([{ transition }]);
      if (query.includes('SELECT publication')) return Promise.resolve([{ publication: publication(market.id) }]);
      return Promise.resolve([]);
    }) as never;
    const authorityPort = new SqlMarketLifecycleAuthority(sql, { listMarkets: async () => ({ markets: [market.id] }) } as never, {
      spotEnabled: true,
      futuresEnabled: false,
    });
    const snapshot = await authorityPort.snapshot(market, { now: '2026-08-24T12:01:00.000Z' });
    expect(snapshot.state).toBe('POST_ONLY');
    expect(snapshot.reasonCode).toBe('trade.market_post_only');
    expect(JSON.stringify(snapshot)).not.toContain('actor-secret');
  });
});
