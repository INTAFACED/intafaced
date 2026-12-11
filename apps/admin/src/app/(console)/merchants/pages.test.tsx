import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { founderCookie, sealFounderSession, type FounderSession } from '@/lib/founder-session';

let incoming = new Headers();
vi.mock('next/headers', () => ({ headers: async () => incoming }));
const operatorEnvOverride = vi.hoisted(() => ({ mode: 'real' as 'real' | 'prod' | 'throws' }));
vi.mock('@/lib/operator-env', async (original) => {
  const actual = await original<typeof import('@/lib/operator-env')>();
  return {
    ...actual,
    readOperatorEnv: () => {
      if (operatorEnvOverride.mode === 'throws') throw new Error('environment refused');
      if (operatorEnvOverride.mode === 'prod') return { ...actual.readOperatorEnv(), appEnv: 'prod' };
      return actual.readOperatorEnv();
    },
  };
});
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ push: () => undefined }),
}));

import MerchantsHome from './page';
import AllMerchants from './all/page';
import MerchantDetail from './[id]/page';
import RegistriesIndex from './registries/page';
import RegistryList from './registries/[kind]/page';
import RegistryNew from './registries/[kind]/new/page';
import RegistryEntry from './registries/[kind]/[key]/page';
import Treasury from './treasury/page';
import Approvals from './approvals/page';
import MerchantsLayout from './layout';

const ORIGINAL_ENV = { ...process.env };
const ORIGIN = 'https://admin.example';
const EDGE = 'http://edge:4000';
const KEY = Buffer.alloc(32, 4);
const USER = '11111111-1111-4111-8111-111111111111';
const MID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date();

function configure(extra: Record<string, string> = {}) {
  vi.stubEnv('ADMIN_ORIGIN', ORIGIN);
  vi.stubEnv('EDGE_URL', EDGE);
  vi.stubEnv('ADMIN_SESSION_SECRET', KEY.toString('base64url'));
  vi.stubEnv('APP_ENV', 'test');
  for (const [k, v] of Object.entries(extra)) vi.stubEnv(k, v);
}
function signIn() {
  const s: FounderSession = {
    userId: USER,
    accessToken: 'founder-access-token',
    refreshToken: 'r',
    issuedAt: NOW.toISOString(),
    expiresAt: new Date(NOW.getTime() + 3_600_000).toISOString(),
    csrf: Buffer.alloc(32, 5).toString('base64url'),
  };
  incoming = new Headers({
    host: 'admin.example',
    cookie: founderCookie(sealFounderSession(s, { origin: ORIGIN, edgeUrl: EDGE, key: KEY }, NOW), 3600).split(';')[0]!,
  });
}

const enabled = () =>
  Response.json({ result: { data: { json: { status: 'enabled', userId: USER, version: '1', changedAt: NOW.toISOString() } } } });
const ok = (data: unknown) => Response.json({ result: { data } });
const notBuilt = (proc: string) =>
  Response.json(
    {
      error: {
        message: `pay.not_built: ${proc} is not built yet`,
        data: { code: 'NOT_IMPLEMENTED', httpStatus: 501, cause: { code: 'pay.not_built' } },
      },
    },
    { status: 501 },
  );

function services(map: Record<string, unknown | ((url: string) => Response)>) {
  const seen: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('accountControls.operatorStatus')) return enabled();
      seen.push(url);
      const proc = decodeURIComponent(url.split('/trpc/')[1] ?? '').split('?')[0]!;
      const handler = Object.entries(map).find(([k]) => proc === k)?.[1];
      if (handler === undefined) return notBuilt(proc);
      return typeof handler === 'function' ? (handler as (u: string) => Response)(url) : ok(handler);
    }),
  );
  return seen;
}

const fresh = { asOf: '2026-10-15T10:00:00.000Z', lagSeconds: 4 };
const globalMetrics = {
  freshness: fresh,
  volume: [{ assetCode: 'USDT', amount: '1234.5' }],
  revenue: [{ assetCode: 'USDT', amount: '12.34' }],
  activeMerchants: 3,
  pendingSettlement: [{ assetCode: 'USDT', amount: '99.99' }],
  openFraudReviews: 2,
  pendingKyb: 5,
  onboardingFunnel: [
    { step: 'status.pending', count: 1 },
    { step: 'status.active', count: 3 },
    { step: 'status.suspended', count: 0 },
    { step: 'status.closed', count: 0 },
    { step: 'kyb.none', count: 0 },
    { step: 'kyb.pending', count: 5 },
    { step: 'kyb.approved', count: 3 },
    { step: 'kyb.rejected', count: 0 },
  ],
  railHealth: [
    { railId: 'card', ok: true, detail: null },
    { railId: 'sepa', ok: false, detail: 'timeout' },
    { railId: 'crypto-native', ok: false, detail: null },
    { railId: 'card-sandbox', ok: false, detail: '' },
    { railId: 'bank-payout', ok: false, detail: 'bank-payout has nothing configured.' },
    { railId: 'crypto-stale', ok: false, detail: 'rail.health_stale ageMs=45000' },
    { railId: 'card-test', ok: true, detail: 'rail.sandbox_only' },
  ],
};
const snapshot = {
  merchantId: MID,
  window: { kind: 'preset', preset: 'rolling_30d' },
  freshness: fresh,
  balances: [{ assetCode: 'USDT', clearing: '10', available: '2500.75' }],
  paymentCount: 7,
  statusMix: [{ status: 'captured', count: 7 }],
  captured: [{ assetCode: 'USDT', amount: '700' }],
  refunded: [{ assetCode: 'USDT', amount: '5' }],
  net: [{ assetCode: 'USDT', amount: '695' }],
  settlements: [{ assetCode: 'USDT', gross: '700', fees: '7', net: '693' }],
  averagePayment: [{ assetCode: 'USDT', amount: '100' }],
  largestPayment: [{ assetCode: 'USDT', amount: '300' }],
  linkUsage: { linksUsed: 2, paymentsViaLinks: 4 },
  feeRevenue: [{ assetCode: 'USDT', amount: '7' }],
  conversionVolume: null,
};
const series = {
  merchantId: MID,
  freshness: fresh,
  points: [{ day: NOW.toISOString().slice(0, 10), assetCode: 'USDT', volume: '700', feeRevenue: '7' }],
};

const html = (element: unknown) => renderToStaticMarkup(element as never);
const sp = (v: Record<string, string> = {}) => Promise.resolve(v);

beforeEach(() => {
  configure();
});
afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function outcome(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
    return 'rendered';
  } catch (e) {
    const digest = String((e as { digest?: string }).digest ?? '');
    if (digest.startsWith('NEXT_REDIRECT')) return `redirect:${digest.split(';')[2]}`;
    if (digest === 'NEXT_HTTP_ERROR_FALLBACK;404' || digest === 'NEXT_NOT_FOUND') return 'not-found';
    throw e;
  }
}

const PAGES: [string, () => Promise<unknown>][] = [
  ['/merchants', () => MerchantsHome({ searchParams: sp() })],
  ['/merchants/all', () => AllMerchants({ searchParams: sp() })],
  ['/merchants/[id]', () => MerchantDetail({ params: Promise.resolve({ id: MID }), searchParams: sp() })],
  ['/merchants/registries', () => RegistriesIndex()],
  ['/merchants/registries/[kind]', () => RegistryList({ params: Promise.resolve({ kind: 'venues' }) })],
  ['/merchants/registries/[kind]/new', () => RegistryNew({ params: Promise.resolve({ kind: 'venues' }) })],
  ['/merchants/registries/[kind]/[key]', () => RegistryEntry({ params: Promise.resolve({ kind: 'venues', key: 'binance-testnet' }) })],
  ['/merchants/treasury', () => Treasury()],
  ['/merchants/approvals', () => Approvals({ searchParams: sp() })],
  ['layout', () => MerchantsLayout({ children: null })],
];

describe('G6: every Merchants page is founder-gated before it reads anything', () => {


  it.each(PAGES)('%s for a signed-in user who is not a founder redirects to /login and reads no merchant data', async (_n, run) => {
    signIn();
    const seen: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        seen.push(url);
        return Response.json({ result: { data: { json: { status: 'not_operator', userId: USER } } } });
      }),
    );
    expect(await outcome(run)).toBe('redirect:/login');
    expect(seen.length).toBeGreaterThan(0);
    expect(
      seen.every((u) => u.includes('/identity/') && (u.includes('accountControls.operatorStatus') || u.includes('staffTestStatus'))),
    ).toBe(true);
  });


});

describe('dashboard', () => {
  beforeEach(signIn);

  it('shows real figures from decimal strings, per asset, with as-of and lag', async () => {
    services({ 'founderAdmin.metrics.global': globalMetrics });
    const out = html(await MerchantsHome({ searchParams: sp() }));
    expect(out).toContain('1,234.50');
    expect(out).toContain('USDT');
    expect(out).toContain('2026-10-15 10:00:00 UTC');
    expect(out).toContain('lag 4 s');
    expect(out).toContain('Pending KYB');
    expect(out).toContain('href="/merchants/all?kyb=pending"');
    expect(out).toContain('Onboarding funnel');
    expect(out).toContain('rail down');
    expect(out).toContain('Crypto transfers');
    expect(out).toContain('Cards');
    expect(out).not.toMatch(/TEST sandbox/);
    expect(out).toContain('Bank payouts');
    expect(out).toContain('bank-payout has nothing configured.');
    expect(out.match(/The rail did not report a reason\./g)?.length).toBe(2);
    expect(out).toContain('timeout');
    expect(out).toContain('No health report in the last 30 seconds (the last one was 45 seconds ago)');
    expect(out).toContain('Test acquirer only: it does not move real money');
    expect(out).not.toContain('rail.health_stale');
    expect(out).not.toContain('rail.sandbox_only');
    expect(out).toContain('Show as a table');
    expect(out).not.toMatch(/NaN|undefined|\[object/);
  });

  it('says "not built yet" when the procedure is a stub, and invents no number', async () => {
    services({});
    const out = html(await MerchantsHome({ searchParams: sp() }));
    expect(out).toContain('Not switched on here');
    expect(out).toContain('founderAdmin.metrics.global');
    expect(out).not.toContain('0.00');
  });


});

describe('all merchants', () => {
  beforeEach(signIn);
  const row = {
    merchantId: MID,
    displayName: 'Acme Shop',
    status: 'active',
    tierId: null,
    kybStatus: 'approved',
    volume: [{ assetCode: 'USDT', amount: '1234.5' }],
    revenue: [],
    openFlags: 1,
  };

  it('lists merchants with chips, links, exact money, filters, pager and an accessible table', async () => {
    const seen = services({
      'founderAdmin.merchants.list': { freshness: fresh, rows: [row], nextCursor: 'NEXTC' },
      'founderAdmin.metrics.global': globalMetrics,
    });
    const out = html(await AllMerchants({ searchParams: sp({ status: 'active' }) }));
    expect(out).toContain(`href="/merchants/${MID}"`);
    expect(out).toContain('1,234.50');
    expect(out).toContain('title="Can take payments within its limits."');
    expect(out).toContain('KYB approved');
    expect(out).toContain('<caption');
    expect(out).toContain('aria-sort="ascending"');
    expect(out).toContain('Export CSV (1)');
    expect(out).toContain('href="/merchants/all?status=active&amp;cursor=NEXTC"');
    expect(out).toContain('The tier filter is not connected');
    expect(decodeURIComponent(seen.find((u) => u.includes('merchants.list'))!)).toContain('"filter":{"status":"active"}');
    expect(decodeURIComponent(seen.find((u) => u.includes('merchants.list'))!)).toContain('"limit":50');
  });




});

describe('merchant drill-down', () => {
  beforeEach(signIn);
  const base = { 'founderAdmin.metrics.merchant': snapshot, 'founderAdmin.metrics.merchantSeries': series };
  const page = (q: Record<string, string> = {}) => MerchantDetail({ params: Promise.resolve({ id: MID }), searchParams: sp(q) });


  const listRow = (displayName: string | null) => ({
    freshness: fresh,
    rows: [{ merchantId: MID, displayName, status: 'active', tierId: null, kybStatus: 'approved', volume: [], revenue: [], openFlags: 0 }],
    nextCursor: null,
  });



  describe('fee story', () => {
    const rule = (layer: 'global' | 'tier' | 'merchant', feeBps: number, flatFee: string | null = null) => ({
      layer,
      scopeId: layer === 'global' ? null : 'x',
      assetCode: 'USDT',
      bands: [{ fromAmount: '0', feeBps, flatFee }],
      spreadBps: null,
      roundingBeneficiary: 'platform',
    });
    const drilldown = (pricing: unknown) => ({
      'founderAdmin.merchants.drilldown': {
        merchantId: MID,
        displayName: 'Acme Shop',
        legalName: 'Acme Trading Ltd',
        status: 'active',
        metrics: snapshot,
        control: { merchantId: MID, tierId: null, archetypeId: null, caps: null, pricing, reserve: null, version: '1', updatedAt: null },
        halts: { readable: true, autoTrip: { enabled: false, consecutiveFailures: null }, states: [] },
        pendingApprovals: [],
        pendingLimitRequests: [],
        recentAudit: [],
        auditTruncated: false,
        operator: { kybStatus: 'approved', openFraudReviews: 0, parentMerchantId: null },
      },
    });

    it('shows the rule in force as a percent with a TEST chip, never as basis points, and says the settlement fee is the account rate', async () => {
      services({ ...base, ...drilldown([rule('global', 250), rule('merchant', 150)]) });
      const out = html(await page());
      expect(out).toContain('1.5%');
      expect(out).not.toContain('2.5%');
      expect(out).toContain('this merchant’s own rule');
      expect(out).toContain('>TEST<');
      expect(out).not.toMatch(/bps|No snapshot/);
      expect(out).toContain('Pricing rule');
      expect(out).not.toContain('The fee this merchant pays');
      expect(out).toContain('The fee taken at settlement is the rate on the merchant’s account, which this console does not read.');
    });

    it('keeps the account-rate line when a payment has settled', async () => {
      services({
        'founderAdmin.metrics.merchant': { ...snapshot, statusMix: [{ status: 'settled', count: 2 }] },
        'founderAdmin.metrics.merchantSeries': series,
        ...drilldown([rule('global', 250)]),
      });
      const out = html(await page());
      expect(out).toContain('2.5%');
      expect(out).toContain('rate on the merchant’s account');
    });

    it('says the account fee is outside the pricing rules rather than inventing a fee', async () => {
      services({ ...base, ...drilldown(null) });
      const out = html(await page());
      expect(out).toContain('The merchant’s own fee is set on its account; this console’s pricing rules do not include it.');
      expect(out).toContain('rate on the merchant’s account');
    });
  });




});


const tierRow = {
  id: 'standard',
  name: 'Standard',
  archetype: 'standard',
  caps: [{ kind: 'daily_intake', assetCode: 'USDT', limit: '1000' }],
  reserve: null,
  approvalThresholds: [{ assetCode: 'USDT', amount: '100' }],
  founderThresholds: [{ assetCode: 'USDT', amount: '1000' }],
  approvalTtlSeconds: 86_400,
  version: '2',
  merchants: 3,
  merchantVisible: false,
  payoutFee: null,
};
const merchantRule = {
  layer: 'merchant',
  scopeId: MID,
  assetCode: 'USDT',
  bands: [{ fromAmount: '0', feeBps: 150, flatFee: '0.3' }],
  spreadBps: null,
  roundingBeneficiary: 'platform',
};
const profile = {
  merchantId: MID,
  tierId: 'standard',
  archetypeId: 'standard',
  caps: [
    { kind: 'daily_intake', assetCode: 'USDT', limit: '1000' },
    { kind: 'per_payment', assetCode: 'USDT', limit: '50' },
    { kind: 'beneficiaries_per_day', limit: 3 },
  ],
  pricing: [merchantRule],
  reserve: { rollingReserveBps: 500, holdDays: 7 },
  version: '4',
  updatedAt: '2026-10-14T10:00:00.000Z',
};
const usageView = {
  merchantId: MID,
  tierId: 'standard',
  asOf: '2026-10-15T10:00:00.000Z',
  rows: [
    { kind: 'daily_intake', assetCode: 'USDT', limit: '1000', used: '850', remaining: '150', resetsAt: '2026-10-16T00:00:00.000Z' },
    { kind: 'per_payment', assetCode: 'USDT', limit: '50', used: null, remaining: null, resetsAt: null },
    { kind: 'beneficiaries_per_day', assetCode: null, limit: '3', used: '1', remaining: '2', resetsAt: '2026-10-16T00:00:00.000Z' },
  ],
};
const ruleView = (layer: string, scopeId: string | null, bps: number) => ({
  ruleId: '77777777-7777-4777-8777-777777777777',
  layer,
  scopeId,
  assetCode: 'USDT',
  bands: [{ fromAmount: '0', feeBps: bps, flatFee: null }],
  spreadBps: null,
  roundingBeneficiary: layer === 'global' ? 'merchant' : 'platform',
  minFee: null,
  maxFee: null,
  version: '1',
  createdAt: '2026-10-13T10:00:00.000Z',
});
const rulesByLayer = (url: string) => {
  const input = JSON.parse(decodeURIComponent(new URL(url).searchParams.get('input') ?? '{}')) as { layer?: string };
  const rows =
    input.layer === 'global'
      ? [ruleView('global', null, 200)]
      : input.layer === 'tier'
        ? [ruleView('tier', 'standard', 175)]
        : [ruleView('merchant', MID, 150)];
  return ok(rows);
};
const controlsBase = {
  'founderAdmin.metrics.merchant': snapshot,
  'founderAdmin.metrics.merchantSeries': series,
  'founderAdmin.control.merchant.get': profile,
  'founderAdmin.control.merchant.usage': usageView,
  'founderAdmin.control.tiers.list': [tierRow],
  'founderAdmin.control.pricing.rules': rulesByLayer,
};

const queue = (approvals: unknown[], nextCursor: string | null = null) => ({ approvals, nextCursor });
const namesFor = (url: string) => {
  const input = JSON.parse(decodeURIComponent(new URL(url).searchParams.get('input') ?? '{}')) as { filter?: { merchantId?: string } };
  const id = input.filter?.merchantId ?? '';
  const named: Record<string, string | null> = { [MID]: 'Acme Shop', 'a0000002-0000-4000-8000-000000000002': null };
  return ok({
    freshness: fresh,
    rows:
      id in named
        ? [
            {
              merchantId: id,
              displayName: named[id],
              status: 'active',
              tierId: null,
              kybStatus: 'approved',
              volume: [],
              revenue: [],
              openFlags: 0,
            },
          ]
        : [],
    nextCursor: null,
  });
};


describe('merchant drill-down: Controls tab', () => {
  beforeEach(signIn);
  const page = (q: Record<string, string> = {}) =>
    MerchantDetail({ params: Promise.resolve({ id: MID }), searchParams: sp({ tab: 'controls', ...q }) });

  it('shows tier, caps with usage, layered pricing, reserve and the approval rules, each with an as-of time', async () => {
    services(controlsBase);
    const out = html(await page());
    expect(out).toContain('Standard');
    expect(out).toContain('Controls as of');
    expect(out).toContain('Usage as of 2026-10-15 10:00:00 UTC');
    expect(out).toContain('Money in per day');
    expect(out).toContain('850.00');
    expect(out).toContain('near the cap');
    expect(out).toContain('checked per payment');
    expect(out).toContain('New payout destinations per day');
    expect(out).toContain('2026-10-16 00:00:00 UTC');
    expect(out).toContain('1.50% (150 bps)');
    expect(out).toContain('1.75% (175 bps)');
    expect(out).toContain('2.00% (200 bps)');
    expect(out).toContain('in force');
    expect(out).toContain('overridden');
    expect(out).toContain('The most specific layer wins');
    expect(out).toContain('5.00% (500 bps) held for 7 days');
    expect(out).toContain('Also needs two founders from');
    expect(out).toContain('1,000.00 USDT');
    expect(out).toContain('1 day');
    expect(out).not.toMatch(/NaN|undefined|\[object/);
  });




});



describe('founder approvals queue', () => {
  beforeEach(signIn);
  const listed = (approvals: unknown[]) => ({ 'founderAdmin.approvals.list': queue(approvals), 'founderAdmin.merchants.list': namesFor });
  const page = (q: Record<string, string> = {}) => Approvals({ searchParams: sp(q) });






  it('a stub is "not built yet", a dead service is an error with a retry, an unknown shape is "could not be read"', async () => {
    services({});
    const stub = html(await page());
    expect(stub).toContain('Not switched on here');
    expect(stub).toContain('founderAdmin.approvals.list');
    expect(stub).not.toContain('Waiting for founders');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('operatorStatus')) return enabled();
        throw new Error('ECONNREFUSED');
      }),
    );
    const down = html(await page());
    expect(down).toContain('role="alert"');
    expect(down).toContain('href="/merchants/approvals"');
    services({ 'founderAdmin.approvals.list': { approvals: 'many' } });
    expect(html(await page())).toContain('could not be read');
  });

});

describe('registries', () => {
  beforeEach(signIn);
  const list = (kind: string) => RegistryList({ params: Promise.resolve({ kind }) });


  it('the add form has labelled, described fields, required markers and no credential field', async () => {
    services({});
    const out = html(await RegistryNew({ params: Promise.resolve({ kind: 'venues' }) }));
    expect(out).toContain('<label for="rf-venueId">');
    expect(out).toContain('aria-describedby="rf-venueId-hint"');
    expect(out).toContain('Live (not allowed)');
    expect(out).toContain('Review change');
    expect(out).toContain('never stored here');
    const fieldIds = [...out.matchAll(/id="rf-([A-Za-z]+)"/g)].map((m) => m[1]!);
    expect(fieldIds.length).toBeGreaterThan(8);
    expect(fieldIds.filter((id) => /key|secret|password|token|credential/i.test(id))).toEqual([]);
  });
});


describe('test-data label', () => {
  beforeEach(signIn);


  afterEach(() => {
    operatorEnvOverride.mode = 'real';
  });

  it('is absent in production', async () => {
    services({});
    configure();
    operatorEnvOverride.mode = 'prod';
    const out = html(await MerchantsLayout({ children: null }));
    expect(out).not.toContain('Test data');
    expect(out).not.toContain('test-data-badge');
    expect(out).toContain('Merchants sections');
  });

});
