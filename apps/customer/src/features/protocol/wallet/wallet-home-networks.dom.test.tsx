// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { APP_CHAIN_ID } from './eip1193';
import { TestPolledProvider } from './use-polled';

const OWNER = '0x00000000000000000000000000000000000000aa';
const VENUE_CHAIN = 421614;
const AS_OF = '2026-12-22T12:00:00.000Z';
const TOKEN = '0x00000000000000000000000000000000000000c1';

vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  useVenueMode: () => ({
    mode: 'on',
    status: {
      available: true,
      test: true,
      chainId: 421614,
      venue: { id: 'test', displayName: 'TEST venue' },
      deposit: { chainId: 421614, token: '0x00000000000000000000000000000000000000c1', tokenDecimals: 6, asset: 'USDC-PERP' },
    },
  }),
}));

import { receivesOn } from './wallet-home-data';
import { WalletHomeRoom } from './WalletHomeRoom';
import { TestWalletProvider } from './WalletProvider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Row = { symbol: string; token: string | null; amount: string };
const holds = (chainId: number, rows: Row[]) => ({ ok: true, chainId, address: OWNER, block: '16', asOf: AS_OF, rows, unread: [] });
const DOWN = { ok: false };
const PRICES = { published: true, test: true, source: 'TEST', asOf: AS_OF, prices: [{ asset: 'USDC', usd: '1' }] };
const VENUE = { asOf: AS_OF, rows: [], vaults: { read: false, notOffered: true }, staking: { read: false, detail: '' } };
const ARRIVED = {
  hash: `0x${'ab'.repeat(32)}`,
  timestamp: 1_766_404_800,
  from: '0x00000000000000000000000000000000000000f1',
  to: TOKEN,
  status: 'success',
  transfers: [
    {
      token: { address: '0xe1', symbol: 'TESTUSD', decimals: 6 },
      from: '0x00000000000000000000000000000000000000f1',
      to: OWNER,
      amount: '200000000',
      direction: 'in',
    },
  ],
  native: [],
};
const ETH_ARRIVED = {
  ...ARRIVED,
  hash: `0x${'e1'.repeat(32)}`,
  timestamp: 1_766_404_801,
  to: OWNER,
  transfers: [],
  native: [{ from: ARRIVED.from, to: OWNER, amount: '1500000000000000000', direction: 'in' }],
};
const unanswered = async () => ({ ok: false as const, reason: 'unreachable' as const, status: 503, message: 'TEST' });
const answer = (data: unknown) => ({ data: data as never, failure: null, reload: () => undefined });

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function open(
  product: 'desktop' | 'phone',
  onVenue: unknown,
  onApp: unknown,
  movedOnVenue: unknown = { rows: [], asOfHeight: null },
) {
  vi.stubGlobal('matchMedia', () => Object.assign(new EventTarget(), { matches: product === 'desktop' }));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestResourceProvider
        value={(_load, key) => ({
          resource: key === 'assets:pairs' ? { status: 'ready', data: { tokens: [] } as never } : { status: 'loading' },
          reload: () => undefined,
        })}
      >
        <TestSessionProvider value={{ api: { rest: unanswered, call: unanswered }, userId: 'u1' }}>
          <TestWalletProvider value={{ status: 'connected', address: OWNER, chainId: VENUE_CHAIN }}>
            <TestPolledProvider
              value={(_load, key) => {
                if (key === 'standing:prices') return answer(PRICES);
                if (key.startsWith('assets:venue:')) return answer(VENUE);
                if (key.startsWith('assets:withdrawals:')) return answer({ asOf: AS_OF, value: [] });
                if (key.startsWith('standing:partner:')) return answer([]);
                if (key.startsWith('wallet-home:venue-moves:')) return answer({ deposits: [], withdrawals: [] });
                if (key.startsWith(`activity:wallet:${APP_CHAIN_ID}:`))
                  return answer({ rows: [ETH_ARRIVED, ARRIVED], asOfHeight: 16, traced: true });
                if (key.startsWith(`activity:wallet:${VENUE_CHAIN}:`)) return answer(movedOnVenue);
                if (key.startsWith(`${OWNER}:${VENUE_CHAIN}:`)) return answer(onVenue);
                if (key.startsWith(`${OWNER}:${APP_CHAIN_ID}:`)) return answer(onApp);
                return answer(null);
              }}
            >
              <WalletHomeRoom />
            </TestPolledProvider>
          </TestWalletProvider>
        </TestSessionProvider>
      </TestResourceProvider>,
    ),
  );
  const list = document.querySelector('section[aria-label="In your wallet"], [data-testid="wallet-desk-assets"]');
  return {
    text: list?.textContent ?? '',
    rows: [...(list?.querySelectorAll('[data-asset][data-network]') ?? [])].map((row) => [
      row.getAttribute('data-asset'),
      row.getAttribute('data-network'),
    ]),
    row: (asset: string, network: string) => list?.querySelector(`[data-asset="${asset}"][data-network="${network}"]`)?.textContent ?? '',
    head: document.querySelector('[data-testid="wallet-desk-head"], .app-walletcard')?.textContent ?? '',
    value: document.querySelector('[data-testid="wallet-desk-value"], .app-walletcard')?.textContent ?? '',
    page: document.body.textContent ?? '',
    receive: document.querySelector('#receive')?.textContent ?? '',
  };
}

// Catches: Receive naming a coin the chain just said can't be read, which is what the beta did with USDC on Base Sepolia, a coin
// named twice because it has two contracts, or a network named that nothing can read (#16811). Each is a list of strings like the right one.
it('Receive names the venue’s coins only where they were read, and no coin on a network that wasn’t', () => {
  const [bridge, circle, onBase] = [TOKEN, '0x00000000000000000000000000000000000000c2', '0x00000000000000000000000000000000000000c3'];
  const deposit = { chainId: VENUE_CHAIN, token: bridge, tokenDecimals: 6, asset: 'USDC-PERP' } as never;
  const pays = (chainId: number, network: string, token: string) => ({ chainId, network, token, tokenDecimals: 6 });
  const payouts = [pays(VENUE_CHAIN, 'Arbitrum Sepolia', circle!), pays(APP_CHAIN_ID, 'Base Sepolia', onBase!)];
  const base = (data: unknown, asked = true) => {
    const venue = { chainId: VENUE_CHAIN, name: 'Arbitrum Sepolia', asked: true, unlisted: false, data: holds(VENUE_CHAIN, []) as never };
    const app = { chainId: APP_CHAIN_ID, name: 'Base Sepolia', asked, unlisted: false, data: data as never };
    const [first, second] = receivesOn([venue, app], deposit, payouts);
    expect(first).toMatchObject({ network: 'Arbitrum Sepolia', state: 'read', coins: ['USDC', 'ETH'] });
    return second!.state === 'read' ? second!.coins : second!.state;
  };
  const rows = [{ symbol: 'TESTUSD', token: '0xe1', amount: '200' }];
  expect(base(holds(APP_CHAIN_ID, rows))).toEqual(['USDC', 'ETH', 'TESTUSD']);
  expect(base({ ...holds(APP_CHAIN_ID, rows), unread: ['USDC'] })).toEqual(['ETH', 'TESTUSD']);
  expect(base({ ...holds(APP_CHAIN_ID, [{ symbol: 'USDC', token: onBase!, amount: '7' }]), unread: ['ETH'] })).toEqual(['USDC']);
  expect(base(null)).toBe('reading');
  expect(base(null, false)).toBe('unread');
  expect(base(DOWN)).toBe('unread');
});

describe.each(['desktop', 'phone'] as const)('Wallet home on the %s shows both networks of the wallet (#16539)', (product) => {
  // Catches: coins at the address Receive gives missing from "In your wallet", or a coin held on both networks added twice or
  // merged into one row; the reads of the two networks have one type, so only the drawn page shows which were used.
  it('lists each coin once under its own network, and adds the same coin up once', async () => {
    const page = await open(
      product,
      holds(VENUE_CHAIN, [{ symbol: 'USDC', token: TOKEN, amount: '5' }]),
      holds(APP_CHAIN_ID, [
        { symbol: 'USDC', token: TOKEN, amount: '7' },
        { symbol: 'TESTUSD', token: '0xe1', amount: '200' },
      ]),
    );
    expect(page.rows).toEqual([
      ['USDC', 'Arbitrum Sepolia'],
      ['ETH', 'Arbitrum Sepolia'],
      ['USDC', 'Base Sepolia'],
      ['TESTUSD', 'Base Sepolia'],
    ]);
    expect(page.row('USDC', 'Arbitrum Sepolia')).toContain('5');
    expect(page.row('USDC', 'Base Sepolia')).toContain('7');
    expect(page.row('TESTUSD', 'Base Sepolia')).toContain('200');
    expect(page.row('TESTUSD', 'Base Sepolia')).toContain('Base Sepolia');
    expect(page.head).toContain('12.00');
    expect(page.text).not.toContain('Not read');
  });

  // Catches: an empty wallet claimed while one of its networks didn't answer; a failed read and an empty one both leave no rows.
  it.each([
    ['Base Sepolia', holds(VENUE_CHAIN, []), DOWN],
    ['Arbitrum Sepolia', DOWN, holds(APP_CHAIN_ID, [])],
  ])('names %s when it didn’t answer, and shows no zero for the wallet', async (name, onVenue, onApp) => {
    const page = await open(product, onVenue, onApp);
    expect(page.text).toContain(`Not read, so not counted here: ${name}.`);
    expect(page.value).not.toBe('');
    expect(page.value).not.toMatch(/0\.00/);
    expect(page.head).toContain('—');
  });

  // Catches: Receive naming one network only, or a coin on a network where nothing reads it (#16811). Every wrong pair is a
  // string like the right one, and somebody would send a coin by it.
  it('Receive names each network with the coins read there, and nothing the wallet doesn’t read', async () => {
    const base = [
      { symbol: 'TESTUSD', token: '0x00000000000000000000000000000000000000e1', amount: '200' },
      { symbol: 'USDC', token: '0x00000000000000000000000000000000000000e2', amount: '7' },
      { symbol: 'USDC', token: '0x00000000000000000000000000000000000000e3', amount: '8' },
    ];
    const { receive } = await open(product, holds(VENUE_CHAIN, [{ symbol: 'USDC', token: TOKEN, amount: '5' }]), holds(APP_CHAIN_ID, base));
    expect(receive).toContain('Send only USDC or ETH on Arbitrum Sepolia.');
    expect(receive).toContain('Send only ETH, TESTUSD, USDC (0x0000…00e2), or USDC (0x0000…00e3) on Base Sepolia.');
    expect(receive).not.toContain('Other networks can’t reach this address');
    expect(receive).toContain('The code is for Arbitrum Sepolia. For another network, copy the address.');
    expect(document.querySelector('#receive [data-value]')?.getAttribute('data-value')).toBe(`ethereum:${OWNER}@${VENUE_CHAIN}`);
    if (product === 'phone') expect(receive).toContain('This is beta money on Arbitrum Sepolia and Base Sepolia.');
  });

  // Catches: a coin still named on a network that didn't answer, or an empty wallet told to receive one that was never read.
  it.each([
    ['is empty', holds(APP_CHAIN_ID, []), 'Send only ETH on Base Sepolia.'],
    ['didn’t answer', DOWN, 'Base Sepolia can’t be read right now, so don’t send anything there.'],
  ])('Receive says what to send on Base Sepolia while the wallet there %s', async (_state, onApp, line) => {
    const { receive } = await open(product, holds(VENUE_CHAIN, []), onApp);
    expect(receive).toContain('Send only USDC or ETH on Arbitrum Sepolia.');
    expect(receive).toContain(line);
    expect(receive).not.toContain('TESTUSD');
  });

  // Catches: a payment that arrived on the app's own network missing from the wallet's moves, or the network nobody reads
  // passed over in silence: its empty page has the same type as a real one.
  it('lists the payment that arrived, with its network, and names the network whose moves aren’t read', async () => {
    const page = await open(product, holds(VENUE_CHAIN, []), holds(APP_CHAIN_ID, []));
    const [coin, move] = [...document.querySelectorAll('[data-move="received"]')].map((row) => row.textContent ?? '');
    expect(move).toContain('200');
    expect(move).toContain('Base Sepolia');
    // And ETH that arrived, which had no line (#16783).
    expect(coin).toContain('Received ETH');
    expect(coin).toContain('1.5');
    expect(page.page).toContain('Transfers on Arbitrum Sepolia can’t be read here, so none are listed.');
  });

  // Catches: a payment on Arbitrum Sepolia missing from the wallet's moves (#16785), or ETH that moved there left out without a
  // word: an answer about some coins has the type of a whole one.
  it('lists the payment that arrived on Arbitrum Sepolia, and says which coins were looked for there', async () => {
    const usdc = { ...ARRIVED, hash: `0x${'cd'.repeat(32)}`, timestamp: 1_766_404_802, from: null, to: null };
    const transfers = [{ ...ARRIVED.transfers[0], token: { address: TOKEN, symbol: 'USDC', decimals: 6 }, amount: '5000000' }];
    const coverage = { tokens: ['ETH', 'USDC'], since: 1_790_856_000 };
    const moved = { rows: [{ ...usdc, transfers }], asOfHeight: 340, traced: false, coverage };
    const { page } = await open(product, holds(VENUE_CHAIN, []), holds(APP_CHAIN_ID, []), moved);
    const first = document.querySelector('[data-move="received"]')?.textContent ?? '';
    expect(first).toContain('Received USDC');
    expect(first).toContain('Arbitrum Sepolia');
    expect(page).toContain('On Arbitrum Sepolia, only ETH, USDC transfers since 1 Oct');
    expect(page).toContain('Some ETH that a contract moved there may be missing.');
    expect(page).not.toContain('can’t be read here');
  });
});
