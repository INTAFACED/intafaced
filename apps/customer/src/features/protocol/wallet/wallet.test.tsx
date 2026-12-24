// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DiscoveredWallet, SignResult } from './eip1193';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { WalletConnectionHost } from '../../../shared/wallet-connection-host';
import { useWallet, WalletProvider, type WalletApi } from './WalletProvider';
import { letSignByItself } from './signs-by-itself';

const ADDR = '0x1111111111111111111111111111111111111111';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root, api: WalletApi;
let chain = '0x14a34';
const calls: string[] = [];
let captured: unknown;
let refuseWith: unknown = null;
const listeners = new Map<string, (value: unknown) => void>();
const PERMIT = {
  types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }], Permit: [{ name: 'spender', type: 'address' }] },
  primaryType: 'Permit',
  domain: { chainId: 84532 },
  message: { spender: ADDR },
};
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
  captured = undefined;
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

  describe('a TEST wallet that asks no passkey', () => {
    const DOMAIN = { EIP712Domain: [{ name: 'name', type: 'string' }, ...PERMIT.types.EIP712Domain] };
    const approval = (primaryType: string) => ({
      kind: 'typedData' as const,
      typedData: {
        types: { ...DOMAIN, [primaryType]: [] },
        primaryType,
        domain: { name: 'HyperliquidSignTransaction', chainId: 84532 },
        message: {},
      },
    });
    const practice = (kind: string) => ({
      kind: 'typedData' as const,
      typedData: {
        types: { ...DOMAIN, Action: [{ name: 'kind', type: 'string' }] },
        primaryType: 'Action',
        domain: { name: 'INTAFACED Practice', chainId: 84532 },
        message: { kind },
      },
    });
    const opens = [
      { kind: 'message' as const, message: 'Connect', opens: 'trading' as const },
      approval('HyperliquidTransaction:ApproveAgent'),
      approval('HyperliquidTransaction:ApproveBuilderFee'),
      practice('approve_agent'),
      practice('approve_builder_fee'),
    ];

    it('signs by itself only what opens trading, and shows everything else first', async () => {
      const found = await connected();
      letSignByItself(found.provider);
      for (const request of opens) expect((await openSheet(request))()).toEqual({ status: 'signed', signature: '0xsigned' });
      const moves = [
        { kind: 'message' as const, message: 'Withdraw' },
        approval('HyperliquidTransaction:Withdraw'),
        approval('HyperliquidTransaction:UsdClassTransfer'),
        practice('withdraw'),
        practice('place_order'),
        { kind: 'typedData' as const, typedData: PERMIT },
        { kind: 'transaction' as const, to: ADDR },
      ];
      for (const request of moves) {
        const signed = calls.length;
        const result = await openSheet(request);
        expect(document.body.textContent).toContain('Check before you sign');
        expect(calls).toHaveLength(signed);
        await act(async () => press('Cancel').click());
        expect(result()).toEqual({ status: 'rejected' });
      }
    });

    it('another wallet is asked for those too, whatever it calls itself', async () => {
      await connected();
      for (const request of opens) {
        const result = await openSheet(request);
        expect(document.body.textContent).toContain('Check before you sign');
        await act(async () => press('Cancel').click());
        expect(result()).toEqual({ status: 'rejected' });
      }
      expect(captured).toBeUndefined();
    });
  });

  it('closes the open sheet when the account changes', async () => {
    await connected();
    const result = await openSheet();
    await act(async () => listeners.get('accountsChanged')?.(['0x2222222222222222222222222222222222222222']));
    expect(result()).toEqual({ status: 'rejected' });
    expect(calls).not.toContain('personal_sign');
  });

  it('checks the chain again on Continue even if no event arrived', async () => {
    await connected();
    const result = await openSheet();
    chain = '0x1';
    await act(async () => press('Continue in wallet').click());
    expect(result()).toMatchObject({ status: 'failed', reason: 'chain_mismatch' });
    expect(calls).not.toContain('personal_sign');
  });

  it('shows the exact payload, the account and the chain, and says a permit-like signature can authorise spending', async () => {
    await connected();
    await openSheet({
      kind: 'typedData',
      typedData: { ...PERMIT, primaryType: 'Permit' },
    });
    const text = document.body.textContent ?? '';
    expect(text).toContain('Exact data');
    expect(text).toContain('Permit');
    expect(text).toContain('84532');
    expect(text).toContain('can let a contract or another address act on your behalf');
    expect(text).not.toContain('moves no funds');
  });

  it('a double press of Continue asks the wallet once', async () => {
    await connected();
    await openSheet();
    const go = press('Continue in wallet');
    await act(async () => {
      go.click();
      go.click();
    });
    expect(calls.filter((c) => c === 'personal_sign')).toHaveLength(1);
  });

  it('displays byte-for-byte what it then sends, for each kind of request', async () => {
    await connected();
    const payload = () => document.body.querySelector('[data-sheet-payload]')!.textContent;
    await openSheet({ kind: 'transaction', to: ADDR, value: '0x10', data: '0x095ea7b3' });
    expect(JSON.parse(payload()!)).toEqual(
      ((captured = undefined),
      await (async () => {
        await act(async () => press('Continue in wallet').click());
        return (captured as unknown[])[0];
      })()),
    );
    await openSheet({ kind: 'message', message: 'hello' });
    expect(payload()).toBe('hello');
    await act(async () => press('Continue in wallet').click());
    expect(JSON.stringify(captured)).toContain('0x68656c6c6f');
    await openSheet({ kind: 'typedData', typedData: PERMIT });
    const shown = payload()!;
    await act(async () => press('Continue in wallet').click());
    expect(JSON.parse((captured as string[])[1]!)).toEqual(JSON.parse(shown));
  });

  // Catches: a withdrawal sheet that lists the amount but not where it goes; the destination sat only in the collapsed exact data.
  it('a withdrawal or send names where the money goes, read from what is signed, beside the amount and its unit (#15559)', async () => {
    await connected();
    const fact = (label: string) =>
      Array.from(document.body.querySelectorAll('dl.lt-kv > div'))
        .find((row) => row.querySelector('dt')?.textContent === label)
        ?.querySelector('dd')?.textContent;
    const fields = [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'destination', type: 'string' },
      { name: 'amount', type: 'string' },
      { name: 'time', type: 'uint64' },
    ];
    await openSheet({
      kind: 'typedData',
      typedData: {
        types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }], 'HyperliquidTransaction:Withdraw': fields },
        primaryType: 'HyperliquidTransaction:Withdraw',
        domain: { chainId: 84532 },
        message: { hyperliquidChain: 'Testnet', destination: ADDR, amount: '12.49', time: 1 },
      },
    });
    expect(fact('To')).toBe(`${ADDR} (Your wallet)`);
    expect(fact('Amount')).toBe('12.49 USDC');
    await act(async () => press('Cancel').click());
    const OTHER = '0x2222222222222222222222222222222222222222';
    await openSheet({
      kind: 'typedData',
      typedData: {
        types: {
          EIP712Domain: [{ name: 'chainId', type: 'uint256' }],
          'HyperliquidTransaction:SpotSend': [...fields.slice(0, 2), { name: 'token', type: 'string' }, ...fields.slice(2)],
        },
        primaryType: 'HyperliquidTransaction:SpotSend',
        domain: { chainId: 84532 },
        message: { hyperliquidChain: 'Testnet', destination: OTHER, token: 'HYPE:0x' + '7'.repeat(32), amount: '3', time: 1 },
      },
    });
    expect(fact('To')).toBe(OTHER);
    expect(fact('Amount')).toBe('3 HYPE');
    await act(async () => press('Cancel').click());
    const TOKEN = '0x3333333333333333333333333333333333333333';
    await openSheet({
      kind: 'transaction',
      to: TOKEN,
      data: `0xa9059cbb${ADDR.slice(2).padStart(64, '0')}${(1_500_000).toString(16).padStart(64, '0')}`,
    });
    expect(fact('To')).toBe(`${ADDR} (Your wallet)`);
    expect(fact('Token')).toBe(TOKEN);
    expect(fact('Amount')).toBe('1500000 base units');
    await act(async () => press('Cancel').click());
    await openSheet({ kind: 'transaction', to: OTHER, value: '0x2386f26fc10000' });
    expect(fact('To')).toBe(OTHER);
    expect(fact('Value')).toBe('0.01 ETH');
  });

  it('refuses a spoofed typed message before showing any sheet', async () => {
    await connected();
    const result = await openSheet({ kind: 'typedData', typedData: { ...PERMIT, message: { spender: ADDR, token: ADDR } } });
    expect(result()).toMatchObject({ status: 'failed', reason: 'invalid_request' });
    expect(document.body.textContent).not.toContain('Check before you sign');
  });

  it('cancel then Continue in one batch never asks the wallet', async () => {
    await connected();
    await openSheet();
    const go = press('Continue in wallet');
    await act(async () => {
      press('Cancel').click();
      go.click();
    });
    expect(calls).not.toContain('personal_sign');
  });

  it('WalletConnectionHost shares the live connection across unmounted/remounted WalletProviders without re-running restore RPCs', async () => {
    const found = wallet();
    const announce = () =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: found.info, provider: found.provider } }));
    window.addEventListener('eip6963:requestProvider', announce);
    try {
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider key="desk" scope="venue-desk">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      await act(async () => api.connect(found));
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      const callsBefore = calls.length;
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider key="wallet" scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      expect(calls.length).toBe(callsBefore);
    } finally {
      window.removeEventListener('eip6963:requestProvider', announce);
    }
  });

  it('WalletConnectionHost disconnects and discards user A made wallet when A signs out and user B signs in', async () => {
    const madeA: DiscoveredWallet = {
      ...wallet([ADDR]),
      info: { uuid: 'u-made-a', name: 'INTAFACED Wallet', icon: '', rdns: EMBEDDED_WALLET_RDNS },
    };
    let activeWallet: DiscoveredWallet | null = madeA;
    const announce = () => {
      if (activeWallet) {
        window.dispatchEvent(
          new CustomEvent('eip6963:announceProvider', { detail: { info: activeWallet.info, provider: activeWallet.provider } }),
        );
      }
    };
    window.addEventListener('eip6963:requestProvider', announce);
    try {
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      await act(async () => api.connect(madeA));
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      expect(sessionStorage.getItem('if.web3.wallet')).toBe(EMBEDDED_WALLET_RDNS);

      activeWallet = null;
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey={null}>
            <WalletProvider scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'disconnected', address: null });
      expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();

      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-b">
            <WalletProvider scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'disconnected', address: null });
    } finally {
      window.removeEventListener('eip6963:requestProvider', announce);
    }
  });

  it('WalletConnectionHost disconnects user A browser wallet on sign-out so user B does not inherit it', async () => {
    const extA = wallet([ADDR]);
    const announce = () =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: extA.info, provider: extA.provider } }));
    window.addEventListener('eip6963:requestProvider', announce);
    try {
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      await act(async () => api.connect(extA));
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      expect(sessionStorage.getItem('if.web3.wallet')).toBe(extA.info.rdns);

      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey={null}>
            <WalletProvider scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'disconnected', address: null });
      expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();
    } finally {
      window.removeEventListener('eip6963:requestProvider', announce);
    }
  });

  it('WalletConnectionHost keeps a browser wallet when the same user moves between sub-accounts, and disconnects when user A switches directly to user B', async () => {
    const extA = wallet([ADDR]);
    const announce = () =>
      window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: extA.info, provider: extA.provider } }));
    window.addEventListener('eip6963:requestProvider', announce);
    try {
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider key="user-a:main" scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      await act(async () => api.connect(extA));
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      expect(sessionStorage.getItem('if.web3.wallet')).toBe(extA.info.rdns);
      const callsBefore = calls.length;

      // Same user enters a sub-account (Shell remounts under user-a:sub-1, host ownerKey stays user-a).
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-a">
            <WalletProvider key="user-a:sub-1" scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'connected', address: ADDR });
      expect(sessionStorage.getItem('if.web3.wallet')).toBe(extA.info.rdns);
      expect(calls.length).toBe(callsBefore);

      // Switching directly from user-a to user-b disconnects the browser wallet and clears storage.
      await act(async () =>
        root.render(
          <WalletConnectionHost ownerKey="user-b">
            <WalletProvider key="user-b:main" scope="/wallet">
              <Probe />
            </WalletProvider>
          </WalletConnectionHost>,
        ),
      );
      expect(api).toMatchObject({ status: 'disconnected', address: null });
      expect(sessionStorage.getItem('if.web3.wallet')).toBeNull();
    } finally {
      window.removeEventListener('eip6963:requestProvider', announce);
    }
  });
});
