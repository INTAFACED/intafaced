import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bank from './bank-ops/route';

/**
 * The operator reads merged on main (BANKOPS, P2POPS, MININGBE, MARKETBE, QUANTBE), read through the desk BFFs with what each
 * service's own output schema says it returns. A read whose service answer drifts must show as a failed part, never a table.
 */

const gate = vi.hoisted(() => ({ session: vi.fn<() => Promise<unknown>>() }));
vi.mock('@/lib/admin-bff-gate', () => ({ adminBffSession: gate.session }));

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const ctx = {
  session: {
    userId: FOUNDER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    expiresAt: '2030-01-01T00:00:00.000Z',
    issuedAt: '2026-01-01T00:00:00.000Z',
    csrf: 'c'.repeat(43),
  },
  config: { origin: 'https://admin.example', edgeUrl: 'http://edge:4000', key: Buffer.alloc(32, 1) },
};
const AT = '2026-10-18T01:00:00.000Z';
const ok = (data: unknown) => Response.json({ result: { data } });
const get = (path: string) => new Request(`http://admin.example${path}`);

beforeEach(() => {
  gate.session.mockResolvedValue(ctx);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  gate.session.mockReset();
});

const ANSWERS: Record<string, unknown> = {
  'ops.poolTotals': {
    asOf: AT,
    pools: [
      {
        poolId: 'pool-1',
        assetId: 'USDC',
        amountHeld: '1500.25',
        amountReason: null,
        depositorCount: 3,
        utilisation: null,
        utilisationReason: 'utilisation_not_recorded',
      },
      {
        poolId: 'pool-2',
        assetId: 'BTC',
        amountHeld: null,
        amountReason: 'ledger_unavailable',
        depositorCount: 2,
        utilisation: null,
        utilisationReason: 'utilisation_not_recorded',
      },
    ],
  },
  'ops.loanBook': {
    asOf: AT,
    openCount: 4,
    outstandingPrincipal: [
      { assetId: 'USDC', amount: '1000' },
      { assetId: 'BTC', amount: '0.5' },
    ],
    bands: { healthy: 2, marginCall: 1, liquidation: 0, unpriced: 1 },
    unpriced: [{ loanId: 'loan-9', reason: 'bank.loan_health_price_unset' }],
    oldestPending: null,
  },
  'ops.cardProgramme': {
    simulated: true,
    issued: 10,
    active: 8,
    frozen: 2,
    days: [{ day: '2026-10-17', volume: [{ assetId: 'USDC', amount: '12.5' }], declines: 1 }],
  },
  'ops.cardPartnerTerms': {
    test: true,
    label: 'TEST partner card adapter',
    custodyMode: 'The partner holds the cardholder’s crypto and spends it',
    funder: 'not known',
    reserve: 'not known',
    reserveStatus: 'not_known',
    lossLiability: 'not known',
    lossLiabilityStatus: 'not_known',
  },
  'ops.rampHealth': {
    asOf: AT,
    rails: [
      {
        id: 'ledger',
        provider: 'ledger',
        lastSuccess: AT,
        lastFailure: null,
        openCount: 0,
        failureCount: 1,
        totalCount: 4,
        failureRate: '1/4',
        lastProbeAt: null,
        reason: 'no_heartbeat',
      },
    ],
  },
  'ops.businessApprovals': {
    approvals: [
      {
        businessId: '5a3b9c10-1111-4222-8333-444455556666',
        amount: '50',
        assetId: 'USDC',
        ageSeconds: 60,
        makerHandle: null,
        makerHandleReason: 'handle_unresolved',
        rule: '10',
      },
      {
        businessId: '5a3b9c10-1111-4222-8333-444455556666',
        amount: '70',
        assetId: 'USDC',
        ageSeconds: 30,
        makerHandle: 'ada',
        makerHandleReason: null,
        rule: '10',
      },
    ],
    nextCursor: null,
  },
  'ops.counts': {
    offers: { active: 2, paused: 0, closed: 5 },
    trades: { created: 1, escrowed: 0, fiat_sent: 0, released: 9, cancelled: 3, disputed: 1 },
  },
  'ops.disputeRate24h': { disputesOpened24h: 1, tradesCreated24h: 0, rate: null },
  'ops.offers': {
    offers: [
      {
        id: '5a3b9c10-1111-4222-8333-444455556666',
        makerId: 'm1',
        side: 'sell',
        asset: 'USDT',
        fiatCurrency: 'EUR',
        price: '0.92',
        minAmount: '10',
        maxAmount: '500',
        totalAmount: '500',
        remainingAmount: '250',
        status: 'active',
        methodIds: ['sepa'],
        createdAt: AT,
      },
    ],
    nextCursor: null,
  },
  'ops.trades': {
    trades: [
      {
        id: '6b4c0d21-1111-4222-8333-444455556666',
        offerId: '5a3b9c10-1111-4222-8333-444455556666',
        makerId: 'm1',
        takerId: 't1',
        buyerId: 't1',
        sellerId: 'm1',
        asset: 'USDT',
        fiatCurrency: 'EUR',
        amount: '100',
        price: '0.92',
        fiatAmount: '92',
        method: 'sepa',
        feeBps: 10,
        status: 'disputed',
        resolution: null,
        createdAt: AT,
      },
    ],
    nextCursor: null,
  },
  terms: { feeBps: null, feeReason: 'fee_unconfigured', windowSize: 100, windowSizeReason: null },
  'ops.windows': {
    asOf: AT,
    windows: [
      { windowId: 'w-1', assetId: 'INTA', status: 'open', reward: null, feeBps: null, shareCount: 12, totalWeight: '36', paidAt: null },
    ],
  },
  'ops.shares': { asOf: AT, windows: [{ windowId: 'w-1', acceptedCount: 2, rejectedCount: 1, soloCount: 0, acceptedWeight: '4' }] },
  'ops.workers': { asOf: AT, workers: [], nextCursor: null },
  'ops.sales': {
    rows: [
      { vendorId: '5a3b9c10-1111-4222-8333-444455556666', assetId: 'USDC', settledVolume: '120.5', settledCount: '3', commission: '6.02' },
    ],
    refusedCount: '1',
    pendingCount: '0',
    nextCursor: null,
  },
  'studio.operatorList': {
    strategies: [
      {
        id: 's1',
        accountId: null,
        name: 'Mean reversion',
        language: 'javascript',
        environment: 'paper',
        kind: 'paper',
        claimLabel: 'Paper — not live performance',
        live: false,
        simulated: true,
      },
    ],
    quarantineCount: 0,
  },
};

describe('bank desk: the BANKOPS reads', () => {
  it('a service that answers in a drifted shape fails that read alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/ops.loanBook') ? ok({ ...(ANSWERS['ops.loanBook'] as object), openCount: '4' }) : ok(ANSWERS['ops.poolTotals']),
      ),
    );
    const json = await (await bank.GET(get('/api/bank-ops'))).json();
    expect(json.reads['bank.loan-book'].part).toMatchObject({ kind: 'failed', message: expect.stringContaining('shape') });
    // Both loan sections read the one `ops.loanBook` call, held whole to its record, so the drift fails them both; a read of
    // another call stays up.
    expect(json.reads['bank.loans-unpriced'].part).toMatchObject({ kind: 'failed', message: expect.stringContaining('shape') });
    expect(json.reads['bank.pool-totals'].part).toMatchObject({ kind: 'ok' });
  });
});
