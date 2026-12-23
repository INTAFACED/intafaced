import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import type { VenueRead } from './standing-data';
import { venueRows } from './where-it-sits';

import { TestResourceProvider } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';

const state = vi.hoisted(() => ({
  rows: [] as VenueRead['rows'],
  staking: { read: false, detail: '' } as VenueRead['staking'],
}));

vi.mock('./standing-data', async (original) => {
  const real = await original<typeof import('./standing-data')>();
  return {
    ...real,
    useStanding: () => ({
      networks: [{ chainId: 421614, name: 'TEST chain', data: null, unlisted: false, asked: true }],
      venue: {
        data: {
          asOf: '2026-11-28T12:00:00.000Z',
          rows: state.rows,
          vaults: { read: true, holdings: { positions: [] } },
          staking: state.staking,
        },
        failure: null,
      },
      partner: { state: 'none' },
      withdrawals: { data: null, failure: null },
      standing: { totalUsd: null, btc: null, parts: [], reading: false, unread: [], unpriced: [], prices: null, valuation: null },
      pricesFailed: false,
      prices: null,
    }),
  };
});

import { WhereItSits } from './WhereItSits';

const STATUS = {
  available: true,
  test: true,
  chainId: 421614,
  venue: { id: 'test-venue', displayName: 'TEST venue (testnet)' },
} as never;

const address = '0x00000000000000000000000000000000000000aa';

function renderMoney(rows: VenueRead['rows'], connected = true) {
  state.rows = rows;
  const win = new Window({ url: 'https://example.test/money' });
  const prevLocation = globalThis.location;
  Object.defineProperty(globalThis, 'location', { value: win.location, configurable: true });
  try {
    win.document.body.innerHTML = renderToString(
      <TestResourceProvider
        value={(_load, key) => {
          const data = key.startsWith('where-moving:')
            ? { value: [] }
            : !connected && key.startsWith('embedded-wallet-address:')
              ? { wallet: { address } }
              : null;
          return { resource: data ? { status: 'ready', data: data as never } : { status: 'loading' }, reload: () => undefined };
        }}
      >
        <TestWalletProvider
          value={
            connected
              ? { status: 'connected', address }
              : {
                  status: 'disconnected',
                  wallets: [{ info: { uuid: 'embedded', name: 'INTAFACED wallet' } }],
                }
          }
        >
          <TestSessionProvider value={{ api: {}, userId: null }}>
            <WhereItSits status={STATUS} />
          </TestSessionProvider>
        </TestWalletProvider>
      </TestResourceProvider>,
    );
  } finally {
    Object.defineProperty(globalThis, 'location', { value: prevLocation, configurable: true });
  }
  return win.document;
}

// Catches: a known address moves Connect inside the breakdown (open on desktop) while the wallet is still disconnected.
function renderVenue(rows: VenueRead['rows']) {
  return renderMoney(rows).querySelector('section[data-testid="source-venue"]');
}

function renderLockedCells(rows: VenueRead['rows']) {
  return [...(renderVenue(rows)?.querySelectorAll('td[data-cell="locked"]') ?? [])];
}

// Catches: delegated or unstaking coins left out of the parts, so a person who staked reads that their money doesn't add up.
it('lists staked, delegated and unstaking coins under Locked, and free plus every locked part makes the total', () => {
  state.staking = {
    read: true,
    asOf: '2026-11-28T12:00:00.000Z',
    account: { asset: 'HYPE', staked: '5', rewards: { total: '0.25' } } as Extract<VenueRead['staking'], { read: true }>['account'],
  };
  const row = {
    asset: 'HYPE',
    free: '3',
    locked: '7',
    total: '10',
    withdrawable: '3',
    split: { inOrders: '1', collateral: '0', stake: '0.5', delegated: '4.5', unstaking: '1' },
    orders: [],
  };
  const partsLine = (rows: VenueRead['rows']) =>
    renderVenue(rows)?.querySelector('[data-testid="source-venue-staking-parts"]')?.getAttribute('data-adds-up');
  try {
    const parts = [...(renderLockedCells([row])[0]?.querySelectorAll('[data-testid="source-venue-split"] li') ?? [])];
    expect(parts.map((li) => [li.getAttribute('data-part'), li.getAttribute('data-amount')])).toEqual([
      ['in-orders', '1'],
      ['collateral', '0'],
      ['stake', '0.5'],
      ['delegated', '4.5'],
      ['unstaking', '1'],
    ]);
    expect(partsLine([row])).toBe('true');
    expect(partsLine([{ ...row, total: '11' }])).toBe('false');
  } finally {
    state.staking = { read: false, detail: '' };
  }
});

// Catches: one open position with two margins on Money, the venue's whole hold above and the position's own figure below (#16855).
// Both are plain decimals the venue reports, so types and schemas pass, and each place alone looks right.
it('gives an open position one margin everywhere, and says what the venue keeps back beyond it', () => {
  const position = { symbol: 'BTC-PERP', side: 'long' as const, margin: '2.35615' };
  const balance = { asset: 'USDC-PERP', free: '20.179999', total: '24.892299', marginFor: { amount: '4.7123', positions: [position] } };
  const doc = renderMoney(venueRows([{ ...balance, locked: '4.7123' }], []));
  const kept = '2.35615 USDC the venue keeps back from withdrawals while a position is open';
  expect(doc.querySelector('[data-tile="locked"]')?.textContent).toContain(`2.35615 USDC as margin for your BTC-PERP long and ${kept}.`);
  const lines = [...doc.querySelectorAll('[data-testid="source-venue-positions"] li')].map((li) => li.textContent);
  expect(lines).toEqual(['BTC-PERP long uses 2.35615 USDC as margin', kept]);
});

// Catches: opening a masked breakdown reveals balances, locked amounts and the connected account.
it('removes private rows and raw amounts but keeps safety controls when balances are hidden', () => {
  const rows = [{ asset: 'USDC', free: '22976.9', locked: '2466.52', total: '25443.42', withdrawable: '22976.9', split: null, orders: [] }];
  const visible = renderMoney(rows).body.innerHTML;
  expect(visible).toContain('2,466.52');
  expect(visible).toContain(address);
  savePreferences({ hideBalances: true });
  try {
    const doc = renderMoney(rows);
    const html = doc.body.innerHTML;
    expect(html).not.toMatch(/2,?466\.52|25,?443\.42|22,?976\.9/);
    expect(html).not.toContain(address);
    expect(html).not.toMatch(/data-(total-usd|value-usd|address|share)=/);
    expect(doc.querySelector('[data-testid="assets-disconnect"]')).not.toBeNull();
    expect(doc.querySelector('[data-testid="assets-emergency"]')).not.toBeNull();
  } finally {
    savePreferences({ hideBalances: false });
  }
  expect(renderMoney(rows).body.innerHTML).toContain('2,466.52');
});
