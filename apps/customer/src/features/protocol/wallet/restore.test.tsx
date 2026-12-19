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
  const goOn = () =>
    act(async () => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Continue in wallet')?.click());

  it('comes back by itself, and the page stays drawn meanwhile', async () => {
    sessionStorage.setItem('if.web3.wallet', EMBEDDED_WALLET_RDNS);
    await draw();
    const page = host.querySelector('[data-page]');
    expect(page?.textContent).toBe('disconnected');
    await announceNow(wallet(EMBEDDED_WALLET_RDNS, ADDR));
    expect(api).toMatchObject({ status: 'connected', address: ADDR });
    expect(host.querySelector('[data-page]')).toBe(page);
  });

  it('signs the first press made before it was back', async () => {
    sessionStorage.setItem('if.web3.wallet', EMBEDDED_WALLET_RDNS);
    await draw();
    const pressed = await press();
    expect(pressed.result()).toBe('waiting');
    expect(sheet()).toBeNull();
    await announceNow(wallet(EMBEDDED_WALLET_RDNS, ADDR));
    expect(document.body.textContent).toContain(ADDR);
    await goOn();
    expect(pressed.result()).toEqual({ status: 'signed', signature: SIGNATURE });
  });

  it('signs a press that connected it first, as Move on the Trade page does', async () => {
    installed(wallet(EMBEDDED_WALLET_RDNS, ADDR));
    await draw();
    const atPress = api;
    await act(async () => atPress.connect(atPress.wallets[0]!));
    const pressed = await press(atPress.sign);
    await goOn();
    expect(pressed.result()).toEqual({ status: 'signed', signature: SIGNATURE });
  });

  it('a press made before it was back is never signed by another wallet', async () => {
    installed(wallet('test.wallet', OTHER));
    await draw();
    const atPress = api;
    await act(async () => atPress.connect(atPress.wallets[0]!));
    const pressed = await press(atPress.sign);
    expect(sheet()).toBeNull();
    expect(pressed.result()).toMatchObject({ status: 'failed', reason: 'not_connected' });
  });

  it('a waiting press opens no sheet on the page the person went to next', async () => {
    sessionStorage.setItem('if.web3.wallet', EMBEDDED_WALLET_RDNS);
    await draw('/one');
    const pressed = await press();
    await draw('/two');
    await announceNow(wallet(EMBEDDED_WALLET_RDNS, ADDR));
    expect(sheet()).toBeNull();
    expect(pressed.result()).toEqual({ status: 'rejected' });
  });

  it('that never comes back refuses the waiting press in its time, and one it no longer knows is refused at once', async () => {
    vi.useFakeTimers();
    try {
      sessionStorage.setItem('if.web3.wallet', EMBEDDED_WALLET_RDNS);
      await draw();
      const first = await press();
      await act(async () => vi.advanceTimersByTime(RESTORE_TIMEOUT_MS));
      expect(first.result()).toMatchObject({ status: 'failed', reason: 'not_connected' });
      const second = await press();
      await announceNow(wallet(EMBEDDED_WALLET_RDNS, ADDR, async () => []));
      expect(second.result()).toMatchObject({ status: 'failed', reason: 'not_connected' });
    } finally {
      vi.useRealTimers();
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
