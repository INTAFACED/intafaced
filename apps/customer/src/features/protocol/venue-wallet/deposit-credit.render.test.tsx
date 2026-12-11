// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// J-wallet-09 #3: after the person's deposit, the room says the venue credited it only when the venue's own record of
// THAT transfer says so. The free balance also rises when an order's lock is released, a fill lands or an earlier
// deposit is credited, so a rise in it is never taken as this deposit's credit.
const OWNER = `0x${'1'.repeat(40)}`;
const HASH = `0x${'d'.repeat(64)}`;
const venue = vi.hoisted(() => ({
  free: '100',
  row: null as null | 'confirming' | 'credited',
  balanceReads: 0,
  /** The venue credits the deposit (100 free becomes 125) right after the next balance read: between the room's reads. */
  creditBetweenReads: false,
  /** What the venue shows once the wallet has sent the transfer. */
  afterSend: { free: '100', row: null as null | 'confirming' | 'credited' },
}));

/** The room's waits between reads: each is let go by the test, one round at a time. */
const waits = vi.hoisted(() => ({ pending: [] as (() => void)[] }));
vi.mock('@intafaced/contracts/sleep', () => ({ sleep: () => new Promise<void>((resolve) => waits.pending.push(resolve)) }));
vi.mock('../../session', async (original) => ({
  ...(await original<typeof import('../../session')>()),
  useSession: () => ({ userId: '00000000-0000-4000-8000-000000000009', api: {} }),
}));
vi.mock('./ProfitLock', () => ({ ProfitLock: () => null }));
vi.mock('../wallet/WalletProvider', async (original) => ({
  ...(await original<typeof import('../wallet/WalletProvider')>()),
  useWallet: () => ({
    status: 'connected',
    address: OWNER,
    chainId: 84532,
    guard: null,
    connected: null,
    wallets: [],
    problem: null,
    connect: async () => {},
    disconnect: () => {},
    switchNetwork: async () => {},
    sign: async () => {
      venue.free = venue.afterSend.free;
      venue.row = venue.afterSend.row;
      return { status: 'sent', hash: HASH };
    },
    code: async () => '0x',
  }),
}));
vi.mock('./venue-wallet-api', async (original) => ({
  ...(await original<typeof import('./venue-wallet-api')>()),
  createVenueWalletApi: () => ({
    status: async () => ({
      ok: true,
      data: {
        connections: [
          {
            address: OWNER,
            chainId: 84532,
            connectedAt: '2026-12-05T00:00:00.000Z',
            expiresAt: '2099-01-01T00:00:00.000Z',
            status: 'live',
            holdsKey: false,
          },
        ],
      },
    }),
    authorize: async (address: string, action: string) => ({
      ok: true,
      data: { address, action, live: true, expiresAt: '2099-01-01T00:00:00.000Z' },
    }),
  }),
}));
vi.mock('../../trade', async (original) => ({
  ...(await original<typeof import('../../trade')>()),
  venueApi: () => ({
    accountSummary: async () => ({ ok: true, data: { venueId: 'test', asOf: '2026-12-05T00:00:00.000Z', value: { asset: 'USDC' } } }),
  }),
}));
vi.mock('./venue-account-api', async (original) => ({
  ...(await original<typeof import('./venue-account-api')>()),
  createVenueAccountApi: () => ({
    status: async () => ({
      ok: true,
      data: {
        enabled: true,
        available: true,
        test: true,
        label: 'TEST',
        chainId: 84532,
        deposit: { chainId: 84532, token: `0x${'2'.repeat(40)}`, tokenDecimals: 6, address: `0x${'3'.repeat(40)}`, asset: 'USDC' },
      },
    }),
    balances: async () => {
      venue.balanceReads += 1;
      const free = venue.free;
      if (venue.creditBetweenReads) {
        venue.creditBetweenReads = false;
        venue.free = '125';
        venue.row = 'credited';
      }
      return {
        ok: true,
        data: {
          venueId: 'test',
          asOf: '2026-12-05T00:00:00.000Z',
          value: [{ asset: 'USDC', free, locked: '0', total: free }],
        },
      };
    },
    deposits: async () => ({
      ok: true,
      data: {
        venueId: 'test',
        asOf: '2026-12-05T00:00:00.000Z',
        value: venue.row
          ? [
              {
                depositRef: '84532:0xd:0',
                txHash: HASH,
                asset: 'USDC',
                amount: '25',
                status: venue.row,
                confirmations: venue.row === 'credited' ? 3 : 1,
                required: 3,
                reason: null,
                seenAt: '2026-12-05T00:00:00.000Z',
                explorerUrl: null,
              },
            ]
          : [],
      },
    }),
  }),
}));

import { VenueWalletRoom } from './VenueWalletRoom';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  venue.free = '100';
  venue.row = null;
  venue.balanceReads = 0;
  venue.creditBetweenReads = false;
  venue.afterSend = { free: '100', row: null };
  waits.pending = [];
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});

/** Lets the room's next wait end, and returns once it has read the venue's balance again. */
async function round() {
  await vi.waitFor(() => expect(waits.pending.length).toBeGreaterThan(0));
  const reads = venue.balanceReads;
  await act(async () => waits.pending.shift()!());
  await vi.waitFor(() => expect(venue.balanceReads).toBeGreaterThan(reads));
  await act(async () => {});
}

const note = () => host.querySelector('[data-testid="venue-deposit"]')?.textContent ?? null;
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;

async function depositTwentyFive() {
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<VenueWalletRoom />));
  await vi.waitFor(() => expect(button('Deposit TEST USDC')).toBeDefined());
  const input = host.querySelector<HTMLInputElement>('input[name="venue-amount"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '25');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => button('Deposit TEST USDC').click());
  await vi.waitFor(() => expect(note()).not.toBeNull());
}

describe('the room calls a deposit credited only from the venue’s record of it', () => {
  it('a free balance risen by more than the deposit while the venue still confirms it is not called credited', async () => {
    // An order of 100 cancelled meanwhile: free reads 200, well over 100 + 25, while the deposit is still confirming.
    venue.afterSend = { free: '200', row: 'confirming' };
    await depositTwentyFive();
    const waiting = 'Your wallet sent 25 TEST USDC to the venue. Waiting for the venue to credit it.';
    await round();
    expect(note()).toBe(waiting);
    await round();
    expect(note()).toBe(waiting);

    venue.row = 'credited';
    await round();
    await vi.waitFor(() => expect(note()).toBe('The venue credited 25 TEST USDC.'));
  });

  it('a credit landing between the room’s two reads leaves the figure the venue holds after it, never the one before (J-wallet-09 #3, #14300)', async () => {
    // The venue confirms the deposit, then credits it in the same round the room reads: the figure read first in that
    // round says 100, the list read after it says credited. The figure on screen once the room stops must be 125.
    venue.afterSend = { free: '100', row: 'confirming' };
    await depositTwentyFive();
    await round();
    venue.creditBetweenReads = true;
    const credited = 'The venue credited 25 TEST USDC.';
    for (let i = 0; i < 3 && note() !== credited; i += 1) await round();
    expect(note()).toBe(credited);
    expect(host.querySelector('[data-testid="venue-balance"]')?.textContent).toBe('125 TEST USDC');
    // The room has stopped following: no further round reads the figure again.
    expect(waits.pending).toHaveLength(0);
  });

  it('the venue’s record saying credited is credited, though the free balance fell (an order locked money meanwhile)', async () => {
    venue.afterSend = { free: '50', row: 'credited' };
    await depositTwentyFive();
    await round();
    await vi.waitFor(() => expect(note()).toBe('The venue credited 25 TEST USDC.'));
  });
});
