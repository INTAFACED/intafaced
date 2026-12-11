import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from './activity-filter';

// INTAFACED/intafaced#13167: Activity's venue part lists the venue's withdrawals with their status, hash and fees, and a
// venue with no deposit list (or a withdrawals read that failed) says so beside the list instead of reading as "none".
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
    // The venue reports no time and no hash yet: the time the person asked, its nonce as the reference, "not known".
    expect(pending!.getAttribute('data-ref')).toBe('1764550800000');
    expect(pending!.querySelector('[data-testid="money-act__sub"]')?.textContent).toBe(
      `To ${DEST} · Hash not reported by the venue · Venue fee not known · Network fee 0.2 USDC`,
    );
    expect(pending!.querySelector('[data-testid="money-act__status"]')?.textContent).toBe('Pending');
    expect(pending!.querySelector('[data-testid="money-act__time"] time')?.getAttribute('datetime')).toBe('2026-12-01T01:00:00.000Z');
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
