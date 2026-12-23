// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletBar } from '../../trade';
import type { DiscoveredWallet } from './eip1193';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { RESTORE_TIMEOUT_MS, useWallet, WalletProvider, type WalletApi } from './WalletProvider';

const ADDR = '0x2222222222222222222222222222222222222222';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
let announce: (() => void) | null = null;
let answer: (accounts: string[]) => void = () => undefined;

const slowWallet = (): DiscoveredWallet => ({
  info: { uuid: 'u-restore', name: 'Test Wallet', icon: '', rdns: 'test.wallet' },
  provider: {
    request: ({ method }) => {
      if (method === 'eth_accounts') return new Promise((resolve) => (answer = resolve));
      if (method === 'eth_requestAccounts') return Promise.resolve([ADDR]);
      if (method === 'eth_chainId') return Promise.resolve('0x14a34');
      return Promise.reject(new Error(`unexpected ${method}`));
    },
  },
});
const installed = (found: DiscoveredWallet) => {
  announce = () =>
    window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: found.info, provider: found.provider } }));
  window.addEventListener('eip6963:requestProvider', announce);
};
const render = async () => {
  await act(async () => {
    root.render(
      <WalletProvider>
        <WalletBar />
      </WalletProvider>,
    );
  });
};
const connectButton = () => [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Connect'));
const shownAddress = () => host.querySelector('[data-testid="venue-wallet-address"]')?.textContent ?? null;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  sessionStorage.clear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  if (announce) window.removeEventListener('eip6963:requestProvider', announce);
  announce = null;
});

describe('a remembered wallet', () => {
  it('whose wallet never answers is shown disconnected once the restore has had its time, and a late answer is not adopted', async () => {
    vi.useFakeTimers();
    try {
      sessionStorage.setItem('if.web3.wallet', 'test.wallet');
      installed(slowWallet());
      await render();
      expect(connectButton()).toBeUndefined();
      await act(async () => vi.advanceTimersByTime(RESTORE_TIMEOUT_MS));
      expect(connectButton()?.textContent).toBe('Connect Test Wallet');
      await act(async () => answer([ADDR]));
      expect(shownAddress()).toBeNull();
      expect(connectButton()?.textContent).toBe('Connect Test Wallet');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the app's own wallet, announced only after the page is drawn", () => {
  const SIGNATURE = `0x${'11'.repeat(65)}`;
  const OTHER = '0x3333333333333333333333333333333333333333';
  const MESSAGE = { kind: 'message', message: 'move' } as const;
  let api: WalletApi;
  const Page = () => {
    api = useWallet();
    return <p data-page>{api.status}</p>;
  };
  const draw = async (scope = 'venue-desk') =>
    act(async () =>
      root.render(
        <WalletProvider scope={scope}>
          <Page />
        </WalletProvider>,
      ),
    );
  const wallet = (rdns: string, address: string, accounts: () => Promise<string[]> = async () => [address]): DiscoveredWallet => ({
    info: { uuid: `u-${rdns}`, name: rdns, icon: '', rdns },
    provider: {
      request: async ({ method }) => {
        if (method === 'eth_accounts') return accounts();
        if (method === 'eth_requestAccounts') return [address];
        if (method === 'eth_chainId') return '0x14a34';
        if (method === 'wallet_switchEthereumChain') return null;
        if (method === 'personal_sign') return SIGNATURE;
        throw new Error(`unexpected ${method}`);
      },
    },
  });
  const announceNow = (found: DiscoveredWallet) =>
    act(async () => {
      installed(found);
      announce?.();
    });
  const sheet = () => document.querySelector('[data-sheet-payload]');
  const press = async (signWith: WalletApi['sign'] = api.sign) => {
    let result: unknown = 'waiting';
    await act(async () => void signWith(MESSAGE).then((r) => (result = r)));
    return { result: () => result };
  };

  // Catches: reading the live wallet without its identity check lets a wallet connected meanwhile sign for the address the page showed.
  it('a press made before it was back is never signed by another wallet', async () => {
    installed(wallet('test.wallet', OTHER));
    await draw();
    const atPress = api;
    await act(async () => atPress.connect(atPress.wallets[0]!));
    const pressed = await press(atPress.sign);
    expect(sheet()).toBeNull();
    expect(pressed.result()).toMatchObject({ status: 'failed', reason: 'not_connected' });
  });

  // Catches: a press that waits for the wallet opens its signing sheet over another page after the person has left; no other test changes page during a press.
  it('a waiting press opens no sheet on the page the person went to next', async () => {
    sessionStorage.setItem('if.web3.wallet', EMBEDDED_WALLET_RDNS);
    await draw('/one');
    const pressed = await press();
    await draw('/two');
    await announceNow(wallet(EMBEDDED_WALLET_RDNS, ADDR));
    expect(sheet()).toBeNull();
    expect(pressed.result()).toEqual({ status: 'rejected' });
  });
});
