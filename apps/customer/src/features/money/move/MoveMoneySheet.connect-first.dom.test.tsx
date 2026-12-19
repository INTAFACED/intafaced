// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TestSessionProvider } from '../../session';
import { TestWalletProvider } from '../../protocol';
import { MoveMoneySheet } from './MoveMoneySheet';

(Reflect.get(window, 'happyDOM') as { setViewport(size: { width: number }): void }).setViewport({ width: 390 });

const OWNER = '0x23f3000000000000000000000000000000011e9a';
const AT = '2026-12-13T00:00:00.000Z';
const ROUTE = {
  chainId: 421614,
  token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
  tokenDecimals: 6,
  address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
  asset: 'USDC',
  minimum: '5',
  confirmations: null,
  network: 'Arbitrum Sepolia',
  warning: null,
};
const word = (value: bigint) => `0x${value.toString(16)}`;

// Catches: a deposit from a wallet with no account connection printing the venue's raw refusal code twice and sending
// the trader to another page that drops the amount; the refusal is a typed string, so types pass it.
it('a deposit from an unconnected wallet says so in plain words and connects in the sheet with the amount kept', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(AT));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const server = { connected: false, calls: [] as string[], unread: [] as string[] };
  const signed: { kind: string; data?: string }[] = [];
  const api = {
    canWrite: () => true,
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: async (record: { name: string }) => {
      server.calls.push(record.name);
      if (record.name === 'protocol.venueWallet.authorize')
        return server.connected
          ? { ok: true, data: { address: OWNER, action: 'deposit', live: true, expiresAt: '2099-01-01T00:00:00.000Z' } }
          : {
              ok: false,
              reason: 'refused',
              code: 'protocol.venue_connection_none',
              message: 'protocol.venue_connection_none: This wallet is not connected to your account. Connect it first.',
            };
      if (record.name === 'protocol.venueWallet.challenge')
        return { ok: true, data: { challenge: 'TEST-challenge', message: 'TEST: sign to connect' } };
      if (record.name === 'protocol.venueWallet.open') {
        server.connected = true;
        return { ok: true, data: { address: OWNER, status: 'live', expiresAt: '2099-01-01T00:00:00.000Z' } };
      }
      server.unread.push(record.name);
      return { ok: false, reason: 'error', message: `TEST unread ${record.name}` };
    },
    rest: async (path: string) => {
      if (path === '/venue/status')
        return {
          ok: true,
          data: {
            enabled: true,
            available: true,
            test: true,
            chainId: 421614,
            venue: { id: 'test-venue', displayName: 'TEST venue' },
            deposit: ROUTE,
          },
        };
      if (path === '/venue/balances')
        return { ok: true, data: { asOf: AT, value: [{ asset: 'USDC', free: '0', locked: '0', total: '0', withdrawable: '0' }] } };
      if (path === '/venue/account-summary' || path.includes('summary'))
        return { ok: true, data: { venueId: 'test-venue', asOf: AT, value: { asset: 'USDC' } } };
      server.unread.push(path);
      return { ok: false, reason: 'error', message: `TEST unread ${path}` };
    },
  };
  const wallet = {
    status: 'connected',
    address: OWNER,
    chainId: 421614,
    guard: null,
    read: async (method: string) =>
      method === 'eth_getBlockByNumber'
        ? { number: word(100n), timestamp: word(BigInt(Date.parse(AT) / 1000)) }
        : method === 'eth_call'
          ? `0x${1_000_000_000n.toString(16).padStart(64, '0')}`
          : null,
    sign: async (request: { kind: string; data?: string }) => {
      signed.push(request);
      return request.kind === 'message' ? { status: 'signed', signature: '0xTEST' } : { status: 'rejected' };
    },
  };
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  const says = () => document.body.textContent ?? '';
  const until = (check: () => void) =>
    vi.waitFor(
      async () => {
        await act(async () => undefined);
        check();
      },
      { timeout: 5_000, interval: 20 },
    );
  const buttons = (name: RegExp) => [...document.querySelectorAll('button')].filter((each) => name.test(each.textContent ?? ''));
  const press = async (name: RegExp) => {
    await until(() => expect(buttons(name), `${says()} unread ${server.unread.join(', ')}`).not.toHaveLength(0));
    await act(async () => buttons(name)[0]!.click());
  };
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: 'TEST-user' } as never}>
        <TestWalletProvider value={wallet}>
          <MoveMoneySheet start="deposit" onClose={() => undefined} />
        </TestWalletProvider>
      </TestSessionProvider>,
    ),
  );
  await press(/^250$/);
  await press(/^Deposit 250\.00 USDC$/);

  await until(() => expect(says()).toContain('Your wallet is not connected to your trading account.'));
  expect(says()).toContain('Your 250.00 USDC is kept');
  expect(says()).not.toMatch(/protocol\.|venue_connection/);
  expect(buttons(/Connect/)).toHaveLength(1);
  expect(signed).toEqual([]);

  await press(/^Connect to my account$/);
  await until(() => expect(says()).toContain('You declined it in your wallet. Nothing was sent.'));
  expect(server.calls.filter((name) => name.startsWith('protocol.venueWallet.') && !name.endsWith('authorize'))).toEqual([
    'protocol.venueWallet.challenge',
    'protocol.venueWallet.open',
  ]);
  expect(signed.map((each) => each.kind)).toEqual(['message', 'transaction']);
  expect(signed[1]!.data).toMatch(/0*ee6b280$/);
  expect(says()).toContain('You declined it in your wallet. Nothing was sent.');
  act(() => root.unmount());
  vi.useRealTimers();
});

// Catches: MoveMoneySheet switching wrapper <MoveMoney> to plain <Sheet> when wallet load resolves to zero,
// unmounting the dialog, replaying entrance animation, and dropping focus; types allow both wrappers.
it('keeps the same Sheet element and tab focus mounted when delayed wallet balance resolves to zero', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse(AT));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let resolveBalance!: (value: string) => void;
  const api = {
    canWrite: () => true,
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: async () => ({ ok: false, reason: 'error', message: 'unused' }),
    rest: async (path: string) => {
      if (path === '/venue/status')
        return {
          ok: true,
          data: {
            enabled: true,
            available: true,
            test: true,
            chainId: 421614,
            venue: { id: 'test-venue', displayName: 'TEST venue' },
            deposit: ROUTE,
          },
        };
      if (path === '/venue/balances')
        return { ok: true, data: { asOf: AT, value: [{ asset: 'USDC', free: '25', locked: '0', total: '25', withdrawable: '25' }] } };
      if (path === '/venue/account-summary' || path.includes('summary'))
        return { ok: true, data: { venueId: 'test-venue', asOf: AT, value: { asset: 'USDC', withdrawable: '25' } } };
      return { ok: false, reason: 'error', message: `unused ${path}` };
    },
  };
  const wallet = {
    status: 'connected',
    address: OWNER,
    chainId: 421614,
    guard: null,
    read: (method: string) => {
      if (method === 'eth_call') return new Promise<string>((resolve) => (resolveBalance = resolve));
      if (method === 'eth_getBlockByNumber') return Promise.resolve({ number: word(100n), timestamp: word(BigInt(Date.parse(AT) / 1000)) });
      return Promise.resolve(null);
    },
    sign: async () => ({ status: 'rejected' }),
  };
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  try {
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ api, userId: 'TEST-user' } as never}>
          <TestWalletProvider value={wallet}>
            <MoveMoneySheet start="deposit" onClose={() => undefined} />
          </TestWalletProvider>
        </TestSessionProvider>,
      ),
    );
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(host.querySelector('[aria-label="Keypad"]')).not.toBeNull();
    });
    const sheetBefore = host.querySelector('.app-sheet[role="dialog"]');
    const depositTab = host.querySelector<HTMLButtonElement>('.app-sheet button[role="tab"]');
    expect(sheetBefore).not.toBeNull();
    depositTab!.focus();
    expect(document.activeElement).toBe(depositTab);

    await act(async () => {
      resolveBalance(`0x${'0'.repeat(64)}`);
    });
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(host.querySelector('[data-testid="move-wallet-empty"]')).not.toBeNull();
    });
    expect(host.querySelector('.app-sheet[role="dialog"]')).toBe(sheetBefore);
    expect(document.activeElement).toBe(depositTab);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  }
});
