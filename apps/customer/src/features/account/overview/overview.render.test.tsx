import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The account overview (intafaced issue 14390, the redesign's S23), drawn in each state: the venue's own figures for the
// person's own wallet, the share of each part, the ring, what may be withdrawn, the holdings and the programmes; and the
// loading, switched-off, venue-down, no-wallet, failed-read and empty states. TEST figures only.

type Polled = { data: unknown; failure: unknown };
const state = vi.hoisted(() => ({
  mode: { mode: 'checking' } as unknown,
  owner: '0x00000000000000000000000000000000000000aa' as string | null,
  reads: {} as Record<string, Polled>,
  identity: { status: 'ready', data: { displayName: 'TEST Person', handle: 'test_person', userId: 'u' } } as unknown,
}));

vi.mock('../../session', () => ({ useSession: () => ({ api: {}, userId: '11111111-1111-4111-8111-111111111111' }) }));
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: state.identity, reload: () => undefined }) }));
vi.mock('../../protocol', () => ({
  usePolled: (_load: unknown, key: string) => {
    const read = Object.entries(state.reads).find(([prefix]) => key.startsWith(prefix))?.[1];
    return { data: read?.data ?? null, failure: read?.failure ?? null, reload: () => undefined };
  },
}));
vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  return {
    ...real,
    useVenueMode: () => state.mode,
    useTradingAddress: () => state.owner,
    useVenueApi: () => ({}),
    useAsOfText: () => (iso: string) => `As of ${iso}`,
  };
});

import { AccountOverview } from './AccountOverview';
import { ringDegrees, shareOf } from './overview-math';

const UP = {
  enabled: true,
  available: true,
  test: true,
  chainId: 421614,
  venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
};
const AS_OF = '2026-12-07T05:00:00.000Z';
const SUMMARY = {
  asset: 'USDC',
  equity: '200',
  free: '150',
  usedMargin: '50',
  maintenanceMargin: '10',
  marginRatio: { known: true, value: '0.05' },
  withdrawable: '140',
  marginMode: 'cross',
  cross: {
    state: 'healthy',
    equity: '200',
    maintenanceMargin: '10',
    marginRatio: { known: true, value: '0.05' },
    liquidationEquity: '10',
    rule: 'TEST rule.',
  },
};

function render() {
  const win = new Window({ url: 'https://example.test/account/investing' });
  win.document.body.innerHTML = renderToString(<AccountOverview />);
  return win.document;
}
const text = (doc: ReturnType<typeof render>, id: string) => doc.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

beforeEach(() => {
  state.mode = { mode: 'on', status: UP, reload: () => undefined };
  state.owner = '0x00000000000000000000000000000000000000aa';
  state.reads = {
    'acov:sum:': { data: { asOf: AS_OF, value: SUMMARY }, failure: null },
    'acov:bal:': {
      data: { asOf: AS_OF, value: [{ asset: 'USDC', free: '150', locked: '50', total: '200' }] },
      failure: null,
    },
    'acov:pos:': { data: { asOf: AS_OF, value: [{ symbol: 'ETH-PERP' }, { symbol: 'BTC-PERP' }] }, failure: null },
  };
  state.identity = { status: 'ready', data: { displayName: 'TEST Person', handle: 'test_person', userId: 'u' } };
});

describe('account overview (#14390, S23)', () => {
  it('heads the page with the person’s name and the account’s links, Overview current', () => {
    const doc = render();
    expect(doc.querySelector('h1')?.textContent).toBe('TEST Person');
    const links = [...doc.querySelectorAll('[data-testid="account-overview-nav"] a')].map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links[0]).toEqual(['Overview', '/account/investing']);
    expect(links.at(-1)).toEqual(['Settings', '/uc/account']);
    expect(doc.querySelector('[aria-current="page"]')?.getAttribute('href')).toBe('/account/investing');
  });

  it('shows the venue’s value with each part’s share, the ring, the withdrawable figure, the holdings and the programmes', () => {
    const doc = render();
    expect(text(doc, 'account-overview-equity')).toBe('200 USDC');
    expect(text(doc, 'account-overview-source')).toContain('From TEST venue');
    expect(text(doc, 'account-overview-source')).toContain('TEST');
    expect(doc.querySelector('[data-part="free"] .acov-part__share')?.textContent).toBe('75.00%');
    expect(doc.querySelector('[data-part="used"] .acov-part__share')?.textContent).toBe('25.00%');
    const ring = doc.querySelector('[data-testid="account-overview-ring"]');
    expect(ring?.getAttribute('data-degrees')).toBe('270');
    expect(ring?.getAttribute('aria-label')).toBe('Free to trade: 75.00% of the trading account value');
    expect(text(doc, 'account-overview-withdrawable-now')).toBe('140 USDC');
    expect(doc.querySelector('[data-asset="USDC"]')?.textContent).toBe('USDC15050200');
    expect(doc.querySelector('[data-programme="margin-mode"] [data-state]')?.textContent).toBe('Cross');
    expect(doc.querySelector('[data-programme="margin-health"] [data-state]')?.textContent).toBe('Healthy');
    expect(text(doc, 'account-overview-margin-health')).toContain('Margin ratio 0.05');
    expect(doc.querySelector('[data-programme="perps"] [data-state]')?.textContent).toBe('2 open');
    expect(doc.querySelector('[data-programme="perps"] a')?.getAttribute('href')).toBe('/trade/perps');
  });

  it('says what the venue does not report, never a zero', () => {
    state.reads['acov:sum:'] = {
      data: {
        asOf: AS_OF,
        value: { ...SUMMARY, equity: '0', free: '0', usedMargin: '0', withdrawable: undefined, marginMode: undefined, cross: null },
      },
      failure: null,
    };
    state.reads['acov:pos:'] = { data: null, failure: { ok: false, reason: 'unreachable', message: 'down' } };
    const doc = render();
    expect(text(doc, 'account-overview-withdrawable-now')).toBe('Not reported by the venue');
    expect(doc.querySelector('[data-part="free"] .acov-part__share')?.textContent).toBe('—');
    expect(doc.querySelector('[data-testid="account-overview-ring"]')?.getAttribute('data-degrees')).toBe('none');
    expect(doc.querySelector('[data-programme="margin-mode"] [data-state]')?.textContent).toBe('Not reported');
    expect(doc.querySelector('[data-programme="margin-health"] [data-state]')?.textContent).toBe('No cross position');
    expect(doc.querySelector('[data-programme="perps"] [data-state]')?.textContent).toBe('Not read');
  });

  it('draws an empty venue account with its way to add money', () => {
    state.reads['acov:bal:'] = { data: { asOf: AS_OF, value: [] }, failure: null };
    const doc = render();
    const holdings = doc.querySelector('[data-testid="account-overview-holdings"] [data-kind="empty"]');
    expect(holdings?.textContent).toContain('This venue account holds nothing yet.');
    expect(holdings?.querySelector('a')?.getAttribute('href')).toBe('/money');
  });

  it('keeps the page’s place while the venue is checked and the account is read', () => {
    state.mode = { mode: 'checking' };
    expect(render().querySelector('[data-testid="account-overview-loading"]')?.getAttribute('data-kind')).toBe('loading');
    state.mode = { mode: 'on', status: UP, reload: () => undefined };
    state.reads = {};
    expect(render().querySelector('[data-testid="account-overview-loading"]')?.getAttribute('aria-busy')).toBe('true');
  });

  it('shows a failed read with its retry, and the refusals of a venue switched off or down, and of no wallet', () => {
    state.reads['acov:sum:'] = { data: null, failure: { ok: false, reason: 'unreachable', message: 'down' } };
    const failed = render().querySelector('[data-testid="account-overview-failed"]');
    expect(failed?.getAttribute('role')).toBe('alert');
    expect(failed?.textContent).toContain('Try again');

    state.mode = { mode: 'off' };
    expect(text(render(), 'account-overview-off')).toContain('No trading account here yet');

    state.mode = {
      mode: 'on',
      status: { enabled: true, available: false, refusal: { code: 'trade.venue_down', detail: 'TEST down' } },
      reload: () => undefined,
    };
    const down = text(render(), 'account-overview-down');
    expect(down).toContain('TEST down');
    expect(down).toContain('trade.venue_down');

    state.mode = { mode: 'on', status: UP, reload: () => undefined };
    state.owner = null;
    expect(text(render(), 'account-overview-no-wallet')).toContain('No trading wallet yet');
  });

  it('falls back to the @handle, then to plain words, for the heading', () => {
    state.identity = { status: 'ready', data: { displayName: null, handle: 'test_person', userId: 'u' } };
    expect(render().querySelector('h1')?.textContent).toBe('@test_person');
    state.identity = { status: 'error' };
    expect(render().querySelector('h1')?.textContent).toBe('Your account');
  });
});

describe('overview math', () => {
  it('works each share in scaled bigint, rounded half up, and none for a value of zero or below', () => {
    expect(shareOf('1', '3')).toBe('33.33');
    expect(shareOf('2', '3')).toBe('66.67');
    expect(shareOf('200', '200')).toBe('100.00');
    expect(shareOf('0.000000000000000001', '1000000')).toBe('0.00');
    expect(shareOf('1', '0')).toBeNull();
    expect(shareOf('1', '-5')).toBeNull();
    expect(shareOf('-1', '5')).toBeNull();
    expect(ringDegrees('50.00')).toBe('180');
    expect(ringDegrees('120.00')).toBe('360');
    expect(ringDegrees(null)).toBeNull();
  });
});
