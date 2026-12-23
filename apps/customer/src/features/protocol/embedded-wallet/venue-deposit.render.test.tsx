// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ProtocolEmbeddedWalletRecord } from '@intafaced/contracts/protocol-embedded-wallet';
import { createApiClient } from '../../../shared/api';
import type { EmbeddedWalletClient } from './provider-client';
import { VenueDeposit } from './VenueDeposit';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OWNER = '0x1111111111111111111111111111111111111111';
const HASH = `0x${'ab'.repeat(32)}`;
const AT = '2026-12-23T00:00:00.000Z';
// External: Hyperliquid names the USDC in its perpetual account `USDC-PERP`, and lists spot USDC under its own HyperEVM route.
const REST: Record<string, unknown> = {
  '/venue/status': {
    enabled: true,
    available: true,
    test: true,
    chainId: 421614,
    deposit: {
      chainId: 421614,
      token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
      tokenDecimals: 6,
      address: '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89',
      asset: 'USDC-PERP',
      minimum: '5',
      network: 'Arbitrum Sepolia',
    },
  },
  '/venue/deposit-routes': {
    venueId: 'v',
    asOf: AT,
    value: [
      { asset: 'HYPE', network: 'HyperEVM', how: null },
      { asset: 'USDC', network: 'HyperEVM', how: null },
    ],
  },
  '/venue/deposits': {
    venueId: 'v',
    asOf: AT,
    value: [
      {
        depositRef: 'd1',
        txHash: HASH,
        asset: 'USDC-PERP',
        amount: '10',
        status: 'credited',
        confirmations: 1,
        required: 1,
        reason: null,
        seenAt: AT,
        explorerUrl: null,
      },
    ],
  },
  '/venue/balances': {
    venueId: 'v',
    asOf: AT,
    value: [
      { asset: 'USDC', free: '3', locked: '0', total: '3' },
      { asset: 'USDC-PERP', free: '110', locked: '0', total: '110' },
    ],
  },
};
const CHAIN: Record<string, unknown> = {
  eth_getBlockByNumber: { number: '0x1', timestamp: '0x6949d400' },
  eth_call: '0x5f5e100',
  eth_getBalance: '0xde0b6b3a7640000',
  eth_estimateGas: '0x5208',
  eth_gasPrice: '0x1',
  eth_getTransactionCount: '0x0',
  eth_getTransactionReceipt: null,
};

async function openPanel(refusal: (path: string) => object | null = () => null) {
  const api = createApiClient({
    fetch: async (input) => {
      const { pathname } = new URL(String(input instanceof Request ? input.url : input), 'http://test.local');
      const path = Object.keys(REST).find((each) => pathname.endsWith(each));
      const refused = path === undefined ? null : refusal(path);
      if (refused) return new Response(JSON.stringify(refused), { status: 503, headers: { 'content-type': 'application/json' } });
      return new Response(JSON.stringify(path ? REST[path] : {}), {
        status: path ? 200 : 404,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const sendTransaction = vi.fn(async () => ({ ok: true as const, data: { hash: HASH } }));
  const unsupported = async () => ({ ok: false as const, failure: 'unsupported' as const });
  const client: EmbeddedWalletClient = {
    createPasskey: unsupported,
    signMessage: unsupported,
    signTypedData: unsupported,
    exportKey: unsupported,
    addRecoveryPasskey: unsupported,
    sendTransaction,
    read: async (method) => CHAIN[method],
  };
  const wallet = { address: OWNER, providerWalletId: 'w1' } as ProtocolEmbeddedWalletRecord;
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const says = () => host.textContent ?? '';
  const button = (name: string) => [...host.querySelectorAll('button')].find((each) => each.textContent === name);
  const fill = (field: HTMLInputElement | HTMLSelectElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
    });
  const input = (label: string) =>
    [...host.querySelectorAll('input')].find((each) => each.labels?.[0]?.textContent?.includes(label)) as HTMLInputElement;
  const select = () => host.querySelector('select')!;

  await act(async () =>
    root.render(<VenueDeposit api={api} wallet={wallet} client={client} gasSponsorCode="unset" providerFailure={(failure) => failure} />),
  );
  return { host, root, says, button, fill, input, select, sendTransaction };
}

// Catches: the panel naming the venue's balance (USDC-PERP) as the coin to send, so typed USDC is refused on the network that takes it, or a
// rename that also loses the balance row, so a credited deposit reads 0 (#16796); both names are plain strings, so no type tells them apart.
it('the coin to deposit is USDC, listed or typed, and the credited figure is still the balance the venue calls USDC-PERP', async () => {
  const { host, root, says, button, fill, input, select, sendTransaction } = await openPanel();
  await vi.waitFor(() => {
    expect(host.querySelector('[data-testid="wallet-token-balance"]')?.textContent).toBe('100 USDC');
    expect([...select().options].map((each) => each.textContent)).toEqual(['USDC', 'HYPE, via HyperEVM', 'Another asset…']);
  }, 10_000);
  expect(host.querySelector('[data-testid="deposit-asset"]')!.textContent).toBe('USDC');
  expect(host.querySelector('[data-testid="deposit-minimum"]')!.textContent).toBe('5 USDC');

  await fill(select(), 'HYPE');
  expect(says()).toContain('HYPE is not taken on Arbitrum Sepolia. The venue takes it by another route: HyperEVM.');
  await fill(select(), '');
  await fill(input('Name of the asset'), 'usdc');
  await act(async () => button('Check')!.click());
  expect(says()).not.toContain('is not taken');
  await fill(input('Amount (USDC)'), '10');
  await act(async () => button('Deposit')!.click());
  await vi.waitFor(() => expect(host.querySelector('[data-testid="deposit-venue-figure"]')?.textContent).toBe('110 USDC'), 10_000);
  expect(sendTransaction).toHaveBeenCalledTimes(1);
  expect(says()).not.toContain('USDC-PERP');
  act(() => root.unmount());
}, 30_000);

// Catches: a list of routes that failed once staying lost until the page is reloaded, the server's own words about it on the screen, or a typed
// asset left without an answer or called "not offered" while nobody knows (#16843). The message is a plain string, so no type tells them apart.
it('a list of routes that did not answer is said in plain words, a typed asset gets an honest answer, and the list comes back by itself', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  let answers = false;
  let asked = 0;
  const { host, root, says, button, fill, input, select } = await openPanel((path) => {
    if (path !== '/venue/deposit-routes') return null;
    asked += 1;
    if (answers) return null;
    return {
      code: 'ExchangeNotAvailable',
      message: 'Hyperliquid: /deposit-routes: no answer within the timeout',
      intafacedCode: 'trade.venue.venue_down',
    };
  });
  try {
    await vi.waitFor(() =>
      expect(says()).toContain('The venue’s list of other assets can’t be read right now. We keep trying, so there’s no need to reload.'),
    );
    expect(says()).not.toMatch(/deposit-routes|timeout|Hyperliquid/);

    await fill(select(), '');
    await fill(input('Name of the asset'), 'ZZZZ');
    await act(async () => button('Check')!.click());
    expect(says()).toContain('Whether the venue takes ZZZZ can’t be checked until its list of other assets is read. Nothing was signed.');
    expect(says()).not.toContain('Not offered');

    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    expect(asked).toBeGreaterThan(1);
    expect(says()).toContain('can’t be read right now');
    answers = true;
    await act(async () => void (await vi.advanceTimersByTimeAsync(10_000)));
    await vi.waitFor(() =>
      expect([...select().options].map((each) => each.textContent)).toEqual(['USDC', 'HYPE, via HyperEVM', 'Another asset…']),
    );
    expect(says()).not.toContain('can’t be');
    expect(host.querySelector('[data-asset-way="not_offered"]')?.textContent).toContain('ZZZZ');
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
  }
}, 30_000);
