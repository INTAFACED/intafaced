// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WalletBar } from '../../trade';
import type { DiscoveredWallet } from './eip1193';
import { RESTORE_TIMEOUT_MS, WalletProvider } from './WalletProvider';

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
  it('is never offered Connect before its restore has answered, and comes back connected', async () => {
    sessionStorage.setItem('if.web3.wallet', 'test.wallet');
    installed(slowWallet());
    await render();
    expect(connectButton()).toBeUndefined();
    await act(async () => answer([ADDR]));
    expect(shownAddress()).toBe(ADDR);
    expect(connectButton()).toBeUndefined();
  });

  it('that is no longer authorised is offered Connect once the wallet has said so, and forgotten', async () => {
    sessionStorage.setItem('if.web3.wallet', 'test.wallet');
    installed(slowWallet());
    await render();
    expect(connectButton()).toBeUndefined();
    await act(async () => answer([]));
    expect(connectButton()?.textContent).toBe('Connect Test Wallet');
    expect(shownAddress()).toBeNull();
    expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();
  });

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

  it('whose wallet is not in this browser any more shows the room as disconnected', async () => {
    sessionStorage.setItem('if.web3.wallet', 'gone.wallet');
    installed(slowWallet());
    await render();
    expect(connectButton()?.textContent).toBe('Connect Test Wallet');
  });
});

describe('a wallet that is not remembered', () => {
  it('is offered Connect at first render, and connects when pressed', async () => {
    installed(slowWallet());
    await render();
    const button = connectButton();
    expect(button?.textContent).toBe('Connect Test Wallet');
    await act(async () => button?.click());
    expect(shownAddress()).toBe(ADDR);
  });
});

describe('a wallet connected while the browser blocks storage', () => {
  const forgetWalletAnEarlierTestLeftInThePage = async () => {
    if (host.querySelector('[data-wallet="restoring"]')) await act(async () => answer([]));
  };
  // Catches: /wallet (app Shell) and /dex (Web3 Shell) each mount a WalletProvider, so a person whose browser blocks
  // storage lost the wallet moving between them and Swap stayed off (J-dex-protocol-02 #1); only a remount shows it.
  it('is still connected in the next room that mounts its own provider, until it is disconnected', async () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      installed(slowWallet());
      await render();
      await forgetWalletAnEarlierTestLeftInThePage();
      await act(async () => connectButton()?.click());
      expect(shownAddress()).toBe(ADDR);
      act(() => root.unmount());
      root = createRoot(host);
      await render();
      expect(connectButton()).toBeUndefined();
      await act(async () => answer([ADDR]));
      expect(shownAddress()).toBe(ADDR);
      const disconnect = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Disconnect');
      await act(async () => disconnect?.click());
      act(() => root.unmount());
      root = createRoot(host);
      await render();
      expect(connectButton()?.textContent).toBe('Connect Test Wallet');
    } finally {
      if (own) Object.defineProperty(globalThis, 'sessionStorage', own);
    }
  });
});

describe("the room's network", () => {
  const connectOnVenueChain = async (rdns: string) => {
    let chain = '0x14a34';
    const asked: string[] = [];
    const wallet = slowWallet();
    installed({
      info: { ...wallet.info, rdns },
      provider: {
        request: async (call) => {
          if (call.method === 'wallet_switchEthereumChain') {
            chain = (call.params as { chainId: string }[])[0]!.chainId;
            asked.push(chain);
            return null;
          }
          return call.method === 'eth_chainId' ? chain : wallet.provider.request(call);
        },
      },
    });
    await act(async () =>
      root.render(
        <WalletProvider chainId={421614}>
          <WalletBar />
        </WalletProvider>,
      ),
    );
    await act(async () => connectButton()?.click());
    return asked;
  };

  it("is followed by the app's own wallet, with nothing to press", async () => {
    expect(await connectOnVenueChain('com.intafaced.wallet')).toEqual(['0x66eee']);
    expect(host.textContent).not.toContain('Switch network');
  });

  it('is never switched to in a wallet the person brought until they press', async () => {
    expect(await connectOnVenueChain('test.wallet')).toEqual([]);
    expect(host.textContent).toContain('Switch network');
  });
});
