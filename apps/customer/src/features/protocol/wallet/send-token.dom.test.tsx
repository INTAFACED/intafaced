// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const OWNER = '0x00000000000000000000000000000000000000aa';
const FRIEND = '0x52908400098527886E0F7030069857D2E4169EE7';
const POOL = { address: '0x00000000000000000000000000000000000000b1', name: 'TEST Token A', symbol: 'TESTA', decimals: 18 };
const DEPOSIT = {
  chainId: 421614,
  token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
  tokenDecimals: 6,
  address: '0x00000000000000000000000000000000000000d1',
  asset: 'USDC',
};
const PAID_OUT = { chainId: 421614, network: 'Arbitrum Sepolia', token: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d', tokenDecimals: 6 };

import { TestResourceProvider } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import { SendRoom } from './SendRoom';
import { TestWalletProvider } from './WalletProvider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let chainId = 421614;
let usdc = 0n;
/** Null where the venue pays out only the coin it takes in. */
let paidOut: bigint | null = null;
let eth = 5n * 10n ** 17n;
let pooled = 7n * 10n ** 18n;
const close = () => {
  act(() => root?.unmount());
  root = undefined;
};
beforeEach(() => {
  eth = 5n * 10n ** 17n;
  pooled = 7n * 10n ** 18n;
  chainId = 421614;
  usdc = 0n;
  paidOut = null;
});
afterEach(() => {
  close();
  document.body.replaceChildren();
});

const word = (value: bigint) => `0x${value.toString(16).padStart(64, '0')}`;
const readOnTheWalletsOwnNetwork = async (method: string, params: unknown[]) => {
  if (method === 'eth_getBlockByNumber') return { number: '0x10', timestamp: '0x6930f000' };
  if (method === 'eth_getBalance') return word(eth);
  const to = (params[0] as { to?: string }).to?.toLowerCase();
  if (method !== 'eth_call') return null;
  if (chainId === DEPOSIT.chainId)
    return to === DEPOSIT.token ? word(usdc) : to === PAID_OUT.token && paidOut !== null ? word(paidOut) : null;
  return to === POOL.address ? word(pooled) : null;
};
const unanswered = () => new Promise(() => undefined);
const venue = () => ({
  enabled: true,
  available: true,
  test: true,
  chainId: DEPOSIT.chainId,
  deposit: DEPOSIT,
  withdrawalNetworks: paidOut === null ? [] : [PAID_OUT],
});
const rest = (path: string) => (path === '/venue/status' ? Promise.resolve({ ok: true, data: venue() }) : unanswered());

// On the venue's network the pool coin's own network can't be read, so that coin isn't offered.
async function open(search: string, listed = chainId === DEPOSIT.chainId ? 3 : 4, connected = true) {
  window.history.replaceState(null, '', `/wallet/send${search}`);
  const ready = (data: unknown) => ({ resource: { status: 'ready' as const, data }, reload: () => undefined });
  const resources = (_load: unknown, key: string) =>
    key === 'send:pairs'
      ? ready({ tokens: [POOL] })
      : key.startsWith('embedded-wallet-address:')
        ? ready({ provider: null, wallet: null, gasSponsor: { set: false, code: 'wallet.gas_sponsor_unset' } })
        : { resource: { status: 'loading' as const }, reload: () => undefined };
  const wallet = connected
    ? { status: 'connected', address: OWNER, chainId, guard: { ok: true }, wallets: [], read: readOnTheWalletsOwnNetwork, code: unanswered }
    : { status: 'disconnected', address: null, chainId: null, guard: null, wallets: [], read: unanswered };
  const api = { query: unanswered, mutate: unanswered, call: unanswered, rest, canWrite: () => false };
  root ??= createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root!.render(
      <TestSessionProvider value={{ session: null, userId: 'u-1', api }}>
        <TestResourceProvider value={resources as never}>
          <TestWalletProvider value={wallet}>
            <SendRoom />
          </TestWalletProvider>
        </TestResourceProvider>
      </TestSessionProvider>,
    ),
  );
  await act(() => vi.waitFor(() => expect(options().filter((option) => option?.includes('·'))).toHaveLength(listed)));
}

const form = () => document.querySelector('form')!;
const review = () => form().querySelector<HTMLButtonElement>('button[type="submit"]')!;
const options = () => [...form().querySelectorAll('option')].map((option) => option.textContent);
async function type(field: 0 | 1, value: string) {
  const input = form().querySelectorAll('input')[field]!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

// Catches: Send refusing the very coin deposits arrive as, by its contract address, with Review off and no reason beside it; every type and schema allows that screen.
it('from Home, the coin the venue takes is chosen on its own network, each token shows its balance, and Review says what keeps it off', async () => {
  await open(`?to=${FRIEND}&pick=${DEPOSIT.token}`);
  expect(form().querySelector('select')!.selectedOptions[0]!.textContent).toBe('USDC · 0');
  expect(form().textContent).not.toMatch(/The code asked|0x1baabb/i);
  await type(0, '100');
  expect(review().disabled).toBe(true);
  expect(form().textContent).toContain('USDC: you hold 0.');

  close();
  usdc = 250_000_000n;
  await open(`?to=${FRIEND}&pick=${DEPOSIT.token}`);
  expect(document.body.textContent).toContain('Sent on Arbitrum Sepolia.');
  expect(review().disabled).toBe(true);
  expect(form().textContent).toContain('Enter the amount to send.');
  await type(0, '250.000001');
  expect(review().disabled).toBe(true);
  expect(form().textContent).toContain('USDC: you hold 250, less than the amount you typed.');
  await type(0, '100');
  expect(review().disabled).toBe(false);
});

// Catches: a balance read from the network the wallet is on shown as what it holds on another one, where that money is not.
it('a token on a network the wallet is not on reads as not known, never as the balance of the network it is on', async () => {
  chainId = 84532;
  await open('');
  expect(options()).toEqual(['Choose a token', 'ETH · 0.5', 'TEST Token A · 7', 'ETH · balance not known', 'USDC · balance not known']);
});

// Catches: a payment asked for in one token paid in another because the page could not send the one asked for.
it('asked to pay in a token it cannot send, it says so without an address and lets nothing else be sent in its place', async () => {
  await open(`?to=${FRIEND}&token=0x00000000000000000000000000000000000000ee`);
  await type(0, '1');
  expect(form().querySelector('select')!.disabled).toBe(true);
  expect(review().disabled).toBe(true);
  expect(form().textContent).toContain('You were asked to pay in a token that can’t be sent from here.');
  expect(form().textContent).not.toContain('00ee');
});

// Catches: a send the network is sure to refuse offered as if it could go, ending in "the wallet could not complete the request"; only a live balance tells.
it('a wallet with no coin for the network fee is told so before Review, and shown the way that needs none', async () => {
  usdc = 250_000_000n;
  eth = 0n;
  await open(`?to=${FRIEND}&pick=${DEPOSIT.token}`);
  await type(0, '100');
  expect(review().disabled).toBe(true);
  expect(form().textContent).toContain('This wallet holds no ETH on Arbitrum Sepolia.');
  expect(form().querySelector('a')?.getAttribute('href')).toBe('/wallet/venue');
});

// Catches: every token the app's pools trade listed for a person who holds none of them, so the one they hold is hard to find.
it('a pool token the wallet holds none of is not offered', async () => {
  chainId = 84532;
  pooled = 0n;
  await open('', 3);
  expect(options()).toEqual(['Choose a token', 'ETH · 0.5', 'ETH · balance not known', 'USDC · balance not known']);
});

// Catches: our own practice coins offered to a person whose wallet is on another network, where nothing says they hold any (#17000); a type allows the unread balance.
it('a practice coin is offered only once the wallet was read to hold it, and then stays when it can no longer be read', async () => {
  await open('');
  expect(options()).toEqual(['Choose a token', 'ETH · balance not known', 'ETH · 0.5', 'USDC · 0']);
  expect(form().textContent).toContain('Switch your wallet to Base Sepolia to see everything it holds there.');
  close();

  chainId = 84532;
  await open('');
  expect(options()).toContain('TEST Token A · 7');
  chainId = 421614;
  await open('', 4);
  await act(() => vi.waitFor(() => expect(options()).toContain('TEST Token A · balance not known')));
});

// Catches: every coin the app's pools trade listed on the laptop for a visitor, who holds none of them (#17000); the form beside it was right.
it('without a wallet the laptop lists only what anybody can send', async () => {
  await open('', 0, false);
  const listed = [...document.querySelectorAll('[data-send-token]')].map((row) => row.textContent);
  expect(listed).toEqual(['ETHBase Sepolia—', 'ETHArbitrum Sepolia—', 'USDCArbitrum Sepolia—']);
});

// Catches: the two USDC a wallet can hold on one network under one name, so a person sends the one they didn't mean (#17034); both are valid tokens to every type and schema.
it('two coins of one name on one network each say which they are, in the list, the menu and the review', async () => {
  usdc = 250_000_000n;
  paidOut = 40_000_000n;
  const listed = () => [...document.querySelectorAll('[data-send-token]')].map((row) => row.textContent).slice(-2);
  await open(`?to=${FRIEND}&pick=${PAID_OUT.token}`, 4);
  expect(options().slice(-2)).toEqual(['USDC (for trading deposits) · 250', 'USDC (not for trading deposits) · 40']);
  expect(listed()).toEqual(['USDCfor trading depositsArbitrum Sepolia250 USDC', 'USDCnot for trading depositsArbitrum Sepolia40 USDC']);
  await type(0, '15');
  await act(async () => review().click());
  const shown = document.querySelector('dialog')!.textContent;
  expect(shown).toContain('15 USDC (not for trading deposits)');
  expect(shown).toContain(PAID_OUT.token);
  close();

  paidOut = 0n;
  await open('');
  expect(options().at(-1)).toBe('USDC · 250');
});
