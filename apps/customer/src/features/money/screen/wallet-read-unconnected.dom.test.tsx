// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const OWNER = '0x00000000000000000000000000000000000000aa';
const chain = vi.hoisted(() => ({ up: true, asked: [] as string[] }));

vi.mock('../../session', async (original) => {
  const real = await original<object>();
  const unanswered = () => new Promise(() => undefined);
  const api = { query: unanswered, mutate: unanswered, call: unanswered, canWrite: () => false };
  return { ...real, useSession: () => ({ session: null, userId: 'u-1', api }) as never, useApi: () => api as never };
});
vi.mock('../../../shared/resource', () => ({
  useResource: (_load: unknown, key: string) => {
    if (key === 'assets:pairs') return { resource: { status: 'ready', data: { tokens: [] } } };
    if (key.startsWith('embedded-wallet-address:'))
      return {
        resource: {
          status: 'ready',
          data: {
            provider: { id: 'test', displayName: 'TEST provider', test: true, capabilities: { export: true, recovery: true } },
            wallet: {
              address: OWNER,
              providerWalletId: 'w-1',
              provider: 'test',
              idempotencyKey: 'wallet:embedded:u-1',
              createdAt: '2026-12-01T00:00:00.000Z',
              test: true,
              holdsKey: false,
            },
            gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' },
          },
        },
      };
    return { resource: { status: 'loading' } };
  },
}));
vi.mock('../../trade', async (original) => {
  const real = await original<typeof import('../../trade')>();
  const unanswered = () => new Promise(() => undefined);
  const venue = {
    balances: unanswered,
    openOrders: unanswered,
    vaultHoldings: unanswered,
    stakingAccount: unanswered,
    markets: unanswered,
  };
  return { ...real, useVenueApi: () => venue as never };
});

import { useStanding } from './standing-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  chain.asked = [];
});

/** External: the TEST wallet provider's read door answers `{ result }` for the asked chain, or 503 when its node is down. */
function stubProviderNode() {
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    const { method, chainId } = JSON.parse(init.body) as { method: string; chainId: number };
    chain.asked.push(`${String(url)} ${method} ${chainId}`);
    if (!chain.up) return new Response(JSON.stringify({ error: 'chain_unavailable' }), { status: 503 });
    const result =
      method === 'eth_getBlockByNumber'
        ? { number: '0x10', timestamp: '0x6930f000' }
        : method === 'eth_getBalance'
          ? '0xde0b6b3a7640000'
          : null;
    return new Response(JSON.stringify({ result }), { status: 200 });
  });
}

let seen: ReturnType<typeof useStanding>['wallet'] | null = null;
function Probe() {
  seen = useStanding(OWNER, 421614, { network: 'TEST chain', venue: 'TEST venue', venueTest: true }, 'USD').wallet;
  return null;
}

async function render() {
  seen = null;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root!.render(<Probe />));
  await vi.waitFor(() => expect(seen?.data).not.toBeNull());
  return seen!.data!;
}

// Catches: Money and Home saying the wallet's network did not answer on a device with no wallet connected, when it was never asked.
it('with no wallet connected in this browser, the owner balance is read through the embedded wallet client', async () => {
  chain.up = true;
  stubProviderNode();
  const read = await render();
  expect(read).toMatchObject({ ok: true, chainId: 421614, address: OWNER, rows: [{ symbol: 'ETH', token: null, amount: '1' }] });
  expect(chain.asked).toContain('/__test-wallet-provider/client/rpc eth_getBalance 421614');
});

// Catches: a network that was asked and failed reading as an empty wallet (zero) instead of one that did not answer.
it('a network that really fails still reads as not answered, never as zero', async () => {
  chain.up = false;
  stubProviderNode();
  const read = await render();
  expect(read).toEqual({ ok: false });
  expect(chain.asked.length).toBeGreaterThan(0);
});
