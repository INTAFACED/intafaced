// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoveredWallet, SignResult } from './eip1193';
import { useWallet, WalletProvider, type WalletApi } from './WalletProvider';

const ADDR = '0x1111111111111111111111111111111111111111';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root, api: WalletApi;
let chain = '0x14a34';
const calls: string[] = [];
let captured: unknown;
let refuseWith: unknown = null;
const listeners = new Map<string, (value: unknown) => void>();
const wallet = (accounts: string[] = [ADDR]): DiscoveredWallet => ({
  info: { uuid: 'u1', name: 'Test Wallet', icon: '', rdns: 'test.wallet' },
  provider: {
    request: async ({ method, params }) => {
      calls.push(method);
      if (method === 'eth_sendTransaction' || method === 'eth_signTypedData_v4' || method === 'personal_sign') captured = params;
      if (method === 'eth_requestAccounts' || method === 'eth_accounts') return accounts;
      if (method === 'eth_chainId') return chain;
      if (method === 'wallet_switchEthereumChain') {
        chain = '0x14a34';
        return null;
      }
      if (refuseWith && method === 'personal_sign') throw refuseWith;
      if (method === 'eth_signTypedData_v4' || method === 'personal_sign') return '0xsigned';
      if (method === 'eth_sendTransaction') return `0x${'a'.repeat(64)}`;
      throw new Error(`unexpected ${method}`);
    },
    on: (event, listener) => void listeners.set(event, listener as never),
    removeListener: (event) => void listeners.delete(event),
  },
});
function Probe() {
  api = useWallet();
  return <span data-status={api.status} />;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  chain = '0x14a34';
  calls.length = 0;
  refuseWith = null;
  listeners.clear();
  sessionStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function connected() {
  const found = wallet();
  await act(async () => {
    root.render(
      <WalletProvider discovery={false}>
        <Probe />
      </WalletProvider>,
    );
  });
  await act(async () => api.connect(found));
  return found;
}

describe('wallet provider', () => {

  it('a move to another room keeps the connection and cancels an open sheet without asking the wallet', async () => {
    const found = wallet();
    const page = (room: string) => (
      <WalletProvider scope={room} discovery={false}>
        <Probe />
      </WalletProvider>
    );
    await act(async () => root.render(page('/dex')));
    await act(async () => api.connect(found));
    const result = await openSheet();
    expect(document.body.textContent).toContain('Check before you sign');
    await act(async () => root.render(page('/wallet')));
    expect(result()).toEqual({ status: 'rejected' });
    expect(document.body.textContent).not.toContain('Check before you sign');
    expect(calls).not.toContain('personal_sign');
    expect(api).toMatchObject({ status: 'connected', address: ADDR });
  });






  const openSheet = async (request: Parameters<WalletApi['sign']>[0] = { kind: 'message', message: 'hello' }) => {
    let result: SignResult | undefined;
    await act(async () => {
      void api.sign(request).then((r) => (result = r));
    });
    return () => result;
  };
  const press = (label: string) => Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent === label)!;

  // Catches: a wallet-side 4001 (a passkey that did not pass) shown as the person's own cancel; the provider's rejected result type allows a bare status, so only this reads that the words are carried.
  it('a no from the wallet after Continue carries the wallet’s own words, so a check that did not pass is not called the person’s cancel (#14801)', async () => {
    await connected();
    refuseWith = Object.assign(new Error('The passkey check did not pass. Nothing was signed or sent.'), { code: 4001 });
    const result = await openSheet();
    await act(async () => press('Continue in wallet').click());
    expect(result()).toEqual({ status: 'rejected', detail: 'The passkey check did not pass. Nothing was signed or sent.' });
  });










});
