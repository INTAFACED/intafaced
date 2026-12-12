import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from './activity-filter';
import { venueActivityRead } from './activity-sources';

const ok = <T,>(data: T) => ({ ok: true as const, data });

const state = vi.hoisted(() => ({ venue: null as unknown }));

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});
vi.mock('../../session', () => ({ useApi: () => ({}), useSession: () => ({ api: {}, userId: 'TEST-user' }) }));
vi.mock('./deps', async (original) => {
  const real = await original<typeof import('./deps')>();
  return { ...real, useActivity: () => ({ status: 'loading' }) };
});
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    WalletProvider: ({ children }: { children: unknown }) => children,
    usePolled: (_load: unknown, key: string) => ({
      data: key.startsWith('activity:venue:') ? state.venue : null,
      failure: null,
      reload: () => undefined,
    }),
  };
});
vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  return {
    ...real,
    WalletBar: () => null,
    useTradingAddress: () => '0x00000000000000000000000000000000000000aa',
    useVenueApi: () => ({}),
  };
});
vi.mock('./TaxEffects', () => ({ TaxEffects: () => null }));
vi.mock('./CopiedFees', () => ({ CopiedFees: () => null }));
vi.mock('./CsvExport', () => ({ CsvExport: () => null }));

import { SourceActivity } from './SourceActivity';

const STATUS = { available: true, test: true, chainId: 421614, venue: { id: 'test-venue', displayName: 'TEST venue' } } as never;
const HASH = '0x' + 'ab'.repeat(32);
const DEST = '0x00000000000000000000000000000000000000aa';

function render(venue: unknown) {
  state.venue = venue;
  const win = new Window({ url: 'https://example.test/money/activity' });
  const prevLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true });
  try {
    win.document.body.innerHTML = renderToString(
      <SourceActivity status={STATUS} filters={NO_FILTERS} asset={null} hidden={false} source="venue" includeOrders={false} />,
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
      `To ${DEST} · Hash not reported by the venue · Venue fee not known · Network fee 0.2 USDC`,
    );
    expect(pending!.querySelector('[data-testid="money-act__status"]')?.textContent).toBe('Pending');
    expect(pending!.querySelector('[data-testid="money-act__time"] time')?.getAttribute('datetime')).toBe('2026-12-01T01:00:00.000Z');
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

    const down = { ok: false as const, reason: 'error' as const, message: 'Service unavailable', code: 'venue.unavailable' };
    const fill = { fillId: 'f1', filledAt: '2026-12-12T09:05:00.000Z' };
    const kept = venueActivityRead(
      ok({ value: [fill], asOf: '2026-12-12T10:00:00.000Z' }),
      down,
      ok({ value: [] }),
      ok({ value: [] }),
      down,
      ok([]),
    );
    expect(kept.ok && kept.data.fills).toEqual([fill]);
    expect(venueActivityRead(down, ok({ value: [] }), ok({ value: [] }), ok({ value: [] }), ok({ conversions: [] }), ok([])).ok).toBe(
      false,
    );
    const gaps = render(read({ depositsUnread: true, conversionsUnread: true }));
    const said = gaps.querySelector('[data-testid="money-source-note"][data-source="venue"]')?.textContent;
    expect(said).toContain('Your deposits couldn’t be read from TEST venue right now, so none are listed.');
    expect(said).toContain('Your conversions couldn’t be read from TEST venue right now, so none are listed.');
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
