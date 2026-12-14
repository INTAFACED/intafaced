// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = `0x${'1'.repeat(40)}`;
const HASH = `0x${'d'.repeat(64)}`;
const venue = vi.hoisted(() => ({
  free: '100',
  row: null as null | 'confirming' | 'credited',
  balanceReads: 0,
  creditBetweenReads: false,
  afterSend: { free: '100', row: null as null | 'confirming' | 'credited' },
}));

import { PROTOCOL_VENUE_WALLET_AUTHORIZE, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';

const waits = vi.hoisted(() => ({ pending: [] as (() => void)[] }));
vi.mock('@intafaced/contracts/sleep', () => ({ sleep: () => new Promise<void>((resolve) => waits.pending.push(resolve)) }));
vi.mock('./ProfitLock', () => ({ ProfitLock: () => null }));

const sessionApi = {
  call: async (record: { path: string }, input: { address?: string; action?: string }) => {
    if (record.path === PROTOCOL_VENUE_WALLET_STATUS.path)
      return {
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
      };
    if (record.path === PROTOCOL_VENUE_WALLET_AUTHORIZE.path)
      return { ok: true, data: { address: input.address, action: input.action, live: true, expiresAt: '2099-01-01T00:00:00.000Z' } };
    throw new Error(`unexpected ${record.path}`);
  },
  rest: async (path: string) => {
    if (path === '/venue/account-summary')
      return { ok: true, data: { venueId: 'test', asOf: '2026-12-05T00:00:00.000Z', value: { asset: 'USDC' } } };
    if (path === '/venue/status')
      return {
        ok: true,
        data: {
          enabled: true,
          available: true,
          test: true,
          label: 'TEST',
          chainId: 84532,
          deposit: { chainId: 84532, token: `0x${'2'.repeat(40)}`, tokenDecimals: 6, address: `0x${'3'.repeat(40)}`, asset: 'USDC' },
        },
      };
    if (path === '/venue/balances') {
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
    }
    if (path === '/venue/deposits')
      return {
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
      };
    throw new Error(`unexpected ${path}`);
  },
};

import { VenueWalletRoom } from './VenueWalletRoom';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '..';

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
  await act(async () =>
    mounted.render(
      <TestWalletProvider
        value={{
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
        }}
      >
        <TestSessionProvider value={{ userId: '00000000-0000-4000-8000-000000000009', api: sessionApi }}>
          <VenueWalletRoom />
        </TestSessionProvider>
      </TestWalletProvider>,
    ),
  );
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
    venue.afterSend = { free: '100', row: 'confirming' };
    await depositTwentyFive();
    await round();
    venue.creditBetweenReads = true;
    const credited = 'The venue credited 25 TEST USDC.';
    for (let i = 0; i < 3 && note() !== credited; i += 1) await round();
    expect(note()).toBe(credited);
    expect(host.querySelector('[data-testid="venue-balance"]')?.textContent).toBe('125 TEST USDC');
    expect(waits.pending).toHaveLength(0);
  });

  it('the venue’s record saying credited is credited, though the free balance fell (an order locked money meanwhile)', async () => {
    venue.afterSend = { free: '50', row: 'credited' };
    await depositTwentyFive();
    await round();
    await vi.waitFor(() => expect(note()).toBe('The venue credited 25 TEST USDC.'));
  });
});
