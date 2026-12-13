import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import type { VenueRead } from './standing-data';
import { venueRows } from './where-it-sits';
import { TestSessionProvider } from '../../session';

const state = vi.hoisted(() => ({
  rows: [] as VenueRead['rows'],
}));

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../../../shared/resource', () => ({ useResource: () => ({ resource: { status: 'ready', data: { value: [] } } }) }));
vi.mock('..', () => ({
  PartnerHolds: () => null,
  PartnerSend: () => null,
  usePartnerWithdrawable: () => ({ state: 'none' }),
}));
vi.mock('../../protocol', async (original) => {
  const real = await original<typeof import('../../protocol')>();
  return {
    ...real,
    WalletProvider: ({ children }: { children: unknown }) => children,
    createVenueAccountApi: () => ({ deposits: async () => ({ value: [] }) }),
  };
});
vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  return {
    ...real,
    WalletBar: () => null,
    useTradingAddress: () => '0x00000000000000000000000000000000000000aa',
  };
});
vi.mock('./standing-data', async (original) => {
  const real = await original<typeof import('./standing-data')>();
  return {
    ...real,
    useStanding: () => ({
      wallet: { data: null, failure: null },
      venue: {
        data: {
          asOf: '2026-11-28T12:00:00.000Z',
          rows: state.rows,
          vaults: { read: true, holdings: { positions: [] } },
          staking: { read: false, detail: '' },
        },
        failure: null,
      },
      partner: { state: 'none' },
      withdrawals: { data: null, failure: null },
      standing: { totalUsd: null, parts: [], prices: null, valuation: null },
      pricesFailed: false,
      prices: null,
    }),
  };
});
vi.mock('./SourceActivity', () => ({ SourceActivity: () => null }));
vi.mock('./WhereSide', () => ({ WhereSide: () => null }));
vi.mock('./money-drawn', () => ({
  WalletCard: () => null,
  ProtectionPanel: () => null,
  PnlPanel: () => null,
  TradingAccount: () => null,
  SpendingAccount: () => null,
  MoreInMoney: () => null,
}));
vi.mock('./WhereHoldingsChange', () => ({ WhereHoldingsChange: () => null }));

import { WhereItSits } from './WhereItSits';

const STATUS = {
  available: true,
  test: true,
  chainId: 421614,
  venue: { id: 'test-venue', displayName: 'TEST venue (testnet)' },
} as never;

function renderVenue(rows: VenueRead['rows'], url = 'https://example.test/money?where=all') {
  state.rows = rows;
  const win = new Window({ url });
  const prevLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true });
  try {
    win.document.body.innerHTML = renderToString(
      <TestSessionProvider>
        <WhereItSits status={STATUS} />
      </TestSessionProvider>,
    );
  } finally {
    Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true });
  }
  return win.document.querySelector('section[data-testid="source-venue"]');
}

function renderLockedCells(rows: VenueRead['rows']) {
  return [...(renderVenue(rows)?.querySelectorAll('td[data-cell="locked"]') ?? [])];
}

describe('Venue locked cell on a phone (#12569)', () => {
  it('keeps the locked figure and its split list inside one block so the kit never column-stacks Locked under Free', () => {
    const [td] = renderLockedCells([
      {
        asset: 'USDC-PERP',
        free: '22976.9',
        locked: '2466.52',
        total: '25443.42',
        withdrawable: '22976.9',
        split: { inOrders: '0', collateral: '2466.52', stake: '0' },
        orders: [],
      },
    ]);
    if (!td) throw new Error('expected locked cell');
    expect(renderVenue(state.rows, 'https://example.test/money'), 'the venue table sits one tap from the drawn page').toBeNull();

    expect(td.querySelector(':scope > ul')).toBeNull();
    expect(td.childNodes).toHaveLength(1);
    expect(td.children).toHaveLength(1);
    expect(td.textContent).toContain('2,466.52');
    expect(td.querySelector('[data-testid="source-venue-split"] [data-part="collateral"]')?.textContent).toBe('Collateral 2,466.52');
  });

  it('keeps open-order lock notes and unknown-split notes inside the same single block', () => {
    const [td] = renderLockedCells([
      {
        asset: 'USDC',
        free: '480',
        locked: '20',
        total: '500',
        withdrawable: '480',
        split: null,
        orders: [{ id: 'order:0xaa:btc-usdc:abc', symbol: 'BTC-USDC', side: 'buy', locked: '20' }],
      },
    ]);
    if (!td) throw new Error('expected locked cell');

    expect(td.querySelector(':scope > ul')).toBeNull();
    expect(td.querySelector(':scope > p')).toBeNull();
    expect(td.childNodes).toHaveLength(1);
    expect(td.querySelector('[data-testid="source-venue-split-unknown"]')?.textContent).toBe(
      'The venue does not say what holds this lock.',
    );
    expect(td.querySelectorAll('[data-testid="source-venue-locks"] li')).toHaveLength(1);
  });
});

describe('the perp account’s USDC by a name a person understands (#12908)', () => {
  it('the venue’s USDC-PERP row reads as USDC, with Perp account under it', async () => {
    const { balances } = await recordedVenueAccount('J-derivatives-01-hl-venue');
    const section = renderVenue(venueRows(balances, []));
    const perp = section?.querySelector('tr[data-asset="USDC-PERP"] td');
    expect(perp?.querySelector('strong')?.textContent).toBe('USDC');
    expect(perp?.querySelector('.app-row__sub')?.textContent).toBe('Perp account');
    expect(perp?.textContent).not.toContain('PERP');
    expect(section?.querySelector('tr[data-asset="USDC"] td strong')?.textContent).toBe('USDC');
  });
});
