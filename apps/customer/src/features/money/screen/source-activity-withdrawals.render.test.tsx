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
import { RecentSourceActivity, SourceActivity, SourceNote } from './SourceActivity';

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
  it('lists each venue withdrawal with its status, hash, the venue fee and the network fee, or "not known"', () => {
    const doc = render(
      read({
        withdrawals: [
          {
            nonce: '1764547200000',
            asset: 'USDC',
            amount: '25',
            destination: DEST,
            status: 'done',
            fee: { known: true, value: '1' },
            networkFee: { known: false },
            txHash: HASH,
            requestedAt: '2026-12-01T00:00:00.000Z',
            askedAt: '2026-11-30T23:59:59.000Z',
          },
          {
            nonce: '1764550800000',
            asset: 'USDC',
            amount: '5',
            destination: DEST,
            status: 'pending',
            fee: { known: false },
            networkFee: { known: true, value: '0.2' },
            askedAt: '2026-12-01T01:00:00.000Z',
          },
        ],
      }),
    );
    const rows = [...doc.querySelectorAll('tr[data-testid="money-act"][data-kind="withdrawal"]')];
    expect(rows).toHaveLength(2);
    const [pending, done] = rows;
    expect(done!.getAttribute('data-ref')).toBe(HASH);
    expect(done!.getAttribute('data-state')).toBe('completed');
    expect(done!.querySelector('[data-testid="money-act__title"]')?.textContent).toBe('Withdrawal from your venue account');
    expect(done!.querySelector('[data-testid="money-act__sub"]')?.textContent).toBe(
      `To ${DEST} · Hash ${HASH} · Venue fee 1 USDC · Network fee not known`,
    );
    expect(done!.querySelector('[data-testid="money-act__status"]')?.textContent).toBe('Completed');
    expect(done!.querySelector('[data-testid="money-act__time"] time')?.getAttribute('datetime')).toBe('2026-12-01T00:00:00.000Z');
    expect(pending!.getAttribute('data-ref')).toBe('1764550800000');
    expect(pending!.querySelector('[data-testid="money-act__sub"]')?.textContent).toBe(
      `To ${DEST} · Taking longer than usual · Hash not reported by the venue · Venue fee not known · Network fee 0.2 USDC`,
    );
    expect(pending!.querySelector('[data-testid="money-act__status"]')?.textContent).toBe('Pending');
    expect(pending!.querySelector('[data-testid="money-act__time"] time')?.getAttribute('datetime')).toBe('2026-12-01T01:00:00.000Z');
  });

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

  // Catches: the beta's welcome gift, sent on the venue, left off Activity, or a bridge deposit listed twice.
  it('lists money sent to the trading account with its amount, time and TEST label, and a bridge deposit once', () => {
    const at = '2026-12-12T17:30:33.398Z';
    const doc = render(
      read({
        deposits: [
          {
            depositRef: `421614:${HASH}`,
            txHash: HASH,
            asset: 'USDC-PERP',
            amount: '60',
            status: 'credited',
            confirmations: 1,
            required: 1,
            reason: null,
            seenAt: '2026-12-11T00:00:00.000Z',
            explorerUrl: null,
          },
        ],
        arrivals: [
          { arrivalId: `421614:${HASH}`, kind: 'deposit', asset: 'USDC-PERP', amount: '60', arrivedAt: '2026-12-11T00:00:00.000Z' },
          { arrivalId: 'transfer:0xgift', kind: 'transfer_in', asset: 'USDC-PERP', amount: '25', arrivedAt: at },
        ],
      }),
    );
    expect(doc.querySelectorAll('tr[data-testid="money-act"]')).toHaveLength(2);
    const gift = doc.querySelector('tr[data-testid="money-act"][data-kind="transfer_in"]')!;
    expect(gift.querySelector('[data-testid="money-act__title"]')?.textContent).toBe('Received in your trading account');
    expect(gift.querySelector('[data-testid="money-act__amount"]')?.textContent).toMatch(/\+25(\.00)? USDC/);
    expect(gift.querySelector('[data-testid="money-act__time"] time')?.getAttribute('datetime')).toBe(at);
    expect(gift.querySelector('[data-testid="money-act__source"]')?.textContent).toContain('TEST');
    const unread = render(read({ arrivals: null })).querySelector('[data-testid="money-source-note"][data-source="venue"]');
    expect(unread?.textContent).toContain(
      'Money sent to your trading account couldn’t be read from TEST venue right now, so none is listed.',
    );
  });

  it('a venue with no deposit list says so, and a failed withdrawals read says none are listed, never an unexplained empty list', () => {
    const doc = render(read({ depositsOffered: false, withdrawals: null }));
    const note = doc.querySelector('[data-testid="money-source-note"][data-source="venue"]');
    expect(note?.getAttribute('data-state')).toBe('read');
    expect(note?.textContent).toContain('TEST venue publishes no list of deposits, so none are listed here.');
    expect(note?.textContent).toContain('Your withdrawals couldn’t be read from TEST venue right now, so none are listed.');
  });

  it('J-portfolio-03 #1: the note says when the venue reported, once, never "at As of" (#13877)', () => {
    const note = render(read({})).querySelector('[data-testid="money-source-note"][data-source="venue"]');
    expect(note?.textContent).toContain('as TEST venue reports them at ');
    expect(note?.textContent).not.toContain('As of');
  });

  it('a full read adds no such sentence', () => {
    const note = render(read({})).querySelector('[data-testid="money-source-note"][data-source="venue"]');
    expect(note?.textContent).not.toContain('publishes no list');
    expect(note?.textContent).not.toContain('couldn’t be read');
  });
});

describe('Activity for someone with no partner account', () => {
  // Catches: a sentence about a partner account the customer was never told of. It is only copy, so nothing else fails.
  it('says nothing of a partner account in the empty pages or in the note under an unverified customer’s list', () => {
    expect(render(read({})).body.textContent).not.toMatch(/partner account/i);
    const recent = render(null, <RecentSourceActivity status={STATUS} hidden={false} count={5} />).body.textContent;
    expect(recent).not.toMatch(/partner account/i);
    const note = (code: string) =>
      render(
        null,
        <SourceNote
          kind="partner"
          part={{ state: 'refused', code }}
          words={{ reading: '', unread: '', off: null }}
          onRetry={() => undefined}
        />,
      ).body.textContent;
    expect(note('bank.capability_required')).toBe('');
    expect(note('bank.capability_inactive')).toContain('Your partner account’s movements aren’t shown');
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
