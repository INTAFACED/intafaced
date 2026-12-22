import { Window } from 'happy-dom';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { savePreferences } from '../../../shared/preferences';
import type { VenueRead } from './standing-data';
import { venueRows } from './where-it-sits';

import { TestResourceProvider } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import { TestSessionProvider } from '../../session';

const state = vi.hoisted(() => ({
  rows: [] as VenueRead['rows'],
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
          staking: { read: false, detail: '' },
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
it('keeps one Connect button in reach once the embedded address is known', () => {
  const doc = renderMoney([], false);
  expect(doc.querySelector('[data-testid="assets-total"]')).not.toBeNull();
  expect(doc.querySelector('[data-testid="standing-worked-out"]')?.hasAttribute('open')).toBe(true);
  const buttons = doc.querySelectorAll('[data-testid="venue-wallet"] button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0]?.textContent).toBe('Connect INTAFACED wallet');
  expect(buttons[0]?.closest('details')).toBeNull();
});

function renderVenue(rows: VenueRead['rows']) {
  return renderMoney(rows).querySelector('section[data-testid="source-venue"]');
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

    expect(td.querySelector(':scope > ul')).toBeNull();
    expect(td.childNodes).toHaveLength(1);
    expect(td.children).toHaveLength(1);
    expect(td.textContent).toContain('2,466.52');
    expect(td.querySelector('[data-testid="source-venue-split"] [data-part="collateral"]')?.textContent).toBe('Collateral 2,466.52');
  });

  // Catches: "The venue does not say what holds this lock" above the open order that holds all of it.
  it('says the lock is unexplained only for what the open orders leave over, inside the same single block', () => {
    const order = { id: 'order:0xaa:btc-usdc:abc', symbol: 'BTC-USDC', side: 'buy' as const, locked: '20' };
    const row = { asset: 'USDC', free: '480', locked: '20', total: '500', withdrawable: '480', split: null, orders: [order] };
    expect(renderLockedCells([row])[0]?.querySelector('[data-testid="source-venue-split-unknown"]')).toBeNull();
    const [td] = renderLockedCells([
      {
        asset: 'USDC',
        free: '470',
        locked: '30',
        total: '500',
        withdrawable: '470',
        split: null,
        orders: [order],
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
