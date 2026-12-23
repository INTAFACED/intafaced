import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from './activity-filter';

import { TestResourceProvider } from '../../../shared/resource';
import { TestPolledProvider, TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';

type VenueRead = (signal: AbortSignal) => Promise<{ ok: boolean; data?: unknown } | null>;
const state = vi.hoisted(() => ({
  venue: null as unknown,
  load: null as VenueRead | null,
  api: {} as Record<string, () => unknown>,
  bank: { status: 'loading' } as unknown,
}));

vi.mock('../../../data/activity', async (original) => ({
  ...(await original<typeof import('../../../data/activity')>()),
  useActivity: () => state.bank,
}));

vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  return {
    ...real,
    WalletBar: () => null,
    useTradingAddress: () => '0x00000000000000000000000000000000000000aa',
    useVenueMode: () => ({ mode: 'on', status: STATUS }),
    useVenueApi: () => state.api,
    venueConvertApi: () => state.api,
    readAllVenueOrders: async () => ({ ok: true, data: [] }),
  };
});

import Activity from './Activity';
import { SourceActivity } from './SourceActivity';

const STATUS = { available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } } as never;
const HASH = '0x' + 'ab'.repeat(32);
const DEST = '0x00000000000000000000000000000000000000aa';

function render(
  venue: unknown,
  page = <SourceActivity status={STATUS} filters={NO_FILTERS} asset={null} hidden={false} source="venue" includeOrders={false} />,
) {
  state.venue = venue;
  const win = new Window({ url: 'https://example.test/money/activity' });
  const prevLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true });
  try {
    win.document.body.innerHTML = renderToString(
      <TestResourceProvider>
        <TestWalletProvider value={{ status: 'connected', address: DEST }}>
          <TestPolledProvider
            value={(load, key) => {
              const venue = key.startsWith('activity:venue:');
              if (venue) state.load = load as VenueRead;
              const wallet = key.startsWith('activity:wallet:') ? { rows: [], asOfHeight: null } : null;
              return { data: (venue ? state.venue : wallet) as never, failure: null, reload: () => undefined };
            }}
          >
            <TestSessionProvider
              value={{
                api: {
                  rest: (path: string) => {
                    if (path.includes('/deposits')) return state.api.deposits?.();
                    if (path.includes('/arrivals')) return state.api.arrivals?.();
                    if (path.includes('/withdrawals')) return state.api.withdrawals?.();
                    return Promise.resolve({ ok: true, data: { value: [], asOf: '2026-12-12T00:00:00.000Z' } });
                  },
                },
                userId: 'TEST-user',
              }}
            >
              {page}
            </TestSessionProvider>
          </TestPolledProvider>
        </TestWalletProvider>
      </TestResourceProvider>,
    );
  } finally {
    Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true });
  }
  return win.document;
}

const read = (over: Record<string, unknown>) => ({
  fills: [],
  deposits: [],
  depositsOffered: true,
  arrivals: [],
  withdrawals: [],
  conversions: [],
  orders: [],
  funding: [],
  asOf: '2026-12-01T00:00:00.000Z',
  ...over,
});

describe('Activity: venue withdrawals (#13167)', () => {
  // Catches: one venue record that can't be read empties the whole list; the types allow it and the cases
  // above are handed a read that already answered.
  it('still lists a deposit when another of the venue’s records can’t be read', async () => {
    const credited = {
      depositRef: `421614:${HASH}`,
      txHash: HASH,
      asset: 'USDC',
      amount: '60',
      status: 'credited',
      confirmations: 1,
      required: 1,
      reason: null,
      seenAt: '2026-12-11T00:00:00.000Z',
      explorerUrl: null,
    };
    const asOf = '2026-12-12T00:00:00.000Z';
    const none = async () => ({ ok: true, data: { value: [], asOf } });
    state.api = {
      fills: async () => ({ ok: false, code: 'trade.venue_unreachable', message: 'TEST: the fills read was cut off' }),
      deposits: async () => ({ ok: true, data: { value: [credited], asOf } }),
      arrivals: none,
      withdrawals: none,
      fundingPayments: none,
      history: async () => ({ ok: true, data: { conversions: [], asOf } }),
    };
    render(null);
    const answer = await state.load!(new AbortController().signal);
    expect(answer?.ok).toBe(true);
    const rows = render(answer!.data).querySelectorAll('tr[data-testid="money-act"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.querySelector('[data-testid="money-act__amount"]')?.textContent).toMatch(/\+60(\.00)? USDC/);
  });
});

describe('Activity: what the month adds up (#16582)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    state.bank = { status: 'loading' };
  });
  const at = new Date().toISOString();
  const month = (product: 'desktop' | 'phone', venue: Record<string, unknown>, code: string) => {
    state.bank = { status: 'refused', code };
    vi.stubGlobal(
      'window',
      Object.assign(new EventTarget(), { matchMedia: () => Object.assign(new EventTarget(), { matches: product === 'desktop' }) }),
    );
    const doc = render(read({ asOf: at, ...venue }), <Activity search="" />);
    const figures = [...doc.querySelectorAll('[data-testid="money-month"] dd')].slice(0, 3).map((one) => one.textContent);
    return { figures, said: doc.querySelector('[data-testid="money-month"]')?.textContent ?? '', page: doc.body.textContent };
  };
  const received = [{ arrivalId: 'transfer:0xgift', kind: 'transfer_in', asset: 'USDC-PERP', amount: '25', arrivedAt: at }];
  const opened = {
    fillId: 'f1',
    venueClientOrderId: null,
    symbol: 'BTC-PERP',
    side: 'buy',
    price: '90000',
    amount: '0.0005',
    venueFee: '0.02',
    builderFee: '0',
    feeAsset: 'USDC',
    filledAt: at,
    positionBefore: '0',
    realisedPnl: null,
  };

  // Catches: a spending account that only waits for verification counted as a source that failed, so the month reads "—" on
  // the phone and claims an unread source on the computer, above a list that shows the money; types allow both readings.
  it.each(['desktop', 'phone'] as const)(
    'counts the trading account’s money and fee for a person who isn’t verified, on the %s',
    (product) => {
      const { figures, said, page } = month(product, { arrivals: received, fills: [opened] }, 'bank.capability_required');
      expect(figures).toEqual(['+25.00', '0.00', '−0.02']);
      expect(said).not.toContain('Couldn’t read');
      expect(page).toContain('Your spending account opens once you’re verified.');
    },
  );

  // Catches: one unread source hiding the money that was read, or its missing money shown as a known zero.
  it.each(['desktop', 'phone'] as const)('shows the part that was read, and names the account that wasn’t, on the %s', (product) => {
    const { figures, said } = month(product, { arrivals: received, missing: true }, 'bank.capability_required');
    expect(figures).toEqual(['+25.00', '—', '—']);
    expect(said).toContain('Trading account');
    expect(month(product, { arrivals: received }, 'bank.capability_inactive').said).toContain('Spending account');
  });
});
