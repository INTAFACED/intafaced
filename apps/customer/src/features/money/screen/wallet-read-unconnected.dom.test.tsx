// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const OWNER = '0x00000000000000000000000000000000000000aa';
const PAYOUT = {
  chainId: 421614,
  token: '0x00000000000000000000000000000000000000c1',
  tokenDecimals: 6,
  address: '0x00000000000000000000000000000000000000d1',
  asset: 'USDC-PERP',
};
const chain = vi.hoisted(() => ({
  up: true,
  asked: [] as string[],
  listed: [] as { address: string; symbol: string; decimals: number }[],
  token: '0xaf2bc0' as string | null,
}));

const unanswered = () => new Promise(() => undefined);
const sessionApi = { query: unanswered, mutate: unanswered, call: unanswered, rest: unanswered, canWrite: () => false };
const resourceOverride = (_load: unknown, key: string) => {
  const reload = () => undefined;
  if (key === 'assets:pairs') return { resource: { status: 'ready' as const, data: { tokens: chain.listed } }, reload };
  if (key.startsWith('embedded-wallet-address:'))
    return {
      resource: {
        status: 'ready' as const,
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
      reload,
    };
  return { resource: { status: 'loading' as const }, reload };
};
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

import { APP_CHAIN_ID } from '../../protocol';
import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { StandingTotal } from './StandingTotal';
import { useStanding } from './standing-data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  chain.asked = [];
  chain.listed = [];
  chain.token = '0xaf2bc0';
});

/** External: the TEST wallet provider's read door answers `{ result }` for the asked chain, or 503 when its node is down. */
function stubProviderNode() {
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    const { method, chainId, params } = JSON.parse(init.body) as { method: string; chainId: number; params: [{ to?: string }] };
    chain.asked.push(`${String(url)} ${method} ${chainId}`);
    if (!chain.up) return new Response(JSON.stringify({ error: 'chain_unavailable' }), { status: 503 });
    const result =
      method === 'eth_getBlockByNumber'
        ? { number: '0x10', timestamp: '0x6930f000' }
        : method === 'eth_getBalance'
          ? '0xde0b6b3a7640000'
          : method === 'eth_call' && params[0].to?.toLowerCase() === PAYOUT.token
            ? chain.token
            : null;
    return new Response(JSON.stringify({ result }), { status: 200 });
  });
}

let seen: ReturnType<typeof useStanding>['wallet'] | null = null;
let deposit: typeof PAYOUT | null = null;
let chainId = PAYOUT.chainId;
function Probe() {
  const { wallet, standing } = useStanding(OWNER, chainId, { network: 'TEST chain', venue: 'TEST venue', venueTest: true, deposit }, 'USD');
  seen = wallet;
  return <StandingTotal standing={standing} pricesFailed={false} displayCurrency="USD" hidden={false} testId="total" face="headline" />;
}

async function render(route: typeof PAYOUT | null = null, on = PAYOUT.chainId) {
  seen = null;
  chainId = on;
  deposit = route;
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestSessionProvider value={{ session: null, userId: 'u-1', api: sessionApi }}>
        <TestResourceProvider value={resourceOverride as never}>
          <Probe />
        </TestResourceProvider>
      </TestSessionProvider>,
    ),
  );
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

// Catches: a withdrawal paid to the wallet in the venue's own token while Money said the wallet held none.
it('the token the venue pays out in is read in the wallet by the address the venue states, and once when a pool lists it too', async () => {
  chain.up = true;
  stubProviderNode();
  const usdc = { symbol: 'USDC', token: PAYOUT.token, amount: '11.48' };
  expect(await render(PAYOUT)).toMatchObject({ rows: [{ symbol: 'ETH' }, usdc], unread: [] });
  act(() => root?.unmount());
  chain.listed = [{ address: PAYOUT.token.toUpperCase().replace('0X', '0x'), symbol: 'USDC', decimals: 6 }];
  const once = await render({ ...PAYOUT, chainId: APP_CHAIN_ID }, APP_CHAIN_ID);
  expect(once).toMatchObject({ rows: [{ symbol: 'ETH' }, { symbol: 'USDC', amount: '11.48' }], unread: [] });
});

// Catches: a payout token whose balance could not be read shown as a wallet that simply holds less.
it('a payout token that could not be read is named as not known beside the total', async () => {
  chain.up = true;
  chain.token = null;
  stubProviderNode();
  expect(await render(PAYOUT)).toMatchObject({ unread: ['USDC'] });
  expect(document.querySelector('[data-testid="standing-missing"]')?.textContent).toContain('USDC');
});

// Catches: the swap pools' TEST tokens, which live on the app's own network, asked for on the venue's and named to a customer as not known.
it('tokens of pools on another network are neither read nor named, and what was read is shown', async () => {
  chain.up = true;
  chain.listed = [{ address: '0x00000000000000000000000000000000000000e1', symbol: 'TESTA', decimals: 6 }];
  stubProviderNode();
  expect(await render(PAYOUT)).toMatchObject({ rows: [{ symbol: 'ETH' }, { symbol: 'USDC', amount: '11.48' }], unread: [] });
  expect(document.body.textContent).not.toContain('TESTA');
  act(() => root?.unmount());
  chain.token = null;
  expect(await render(PAYOUT)).toMatchObject({ rows: [{ symbol: 'ETH' }], unread: ['USDC'] });
});

// Catches: the venue's token address asked for on a network where it names some other contract, and that balance shown as USDC.
it('a payout token on another network is not read on this one', async () => {
  chain.up = true;
  stubProviderNode();
  expect(await render({ ...PAYOUT, chainId: 1 })).toMatchObject({ rows: [{ symbol: 'ETH' }], unread: [] });
});
