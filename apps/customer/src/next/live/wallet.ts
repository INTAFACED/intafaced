import { runSignRequest, type Eip1193Provider, type SignRequest, type SignResult } from '../../features/protocol/plain';
import { discoverWallets, firstAddress, parseChainId, toHexChainId, type DiscoveredWallet } from '../../shared/eip1193';
import { cell } from './cell';

const REMEMBER_KEY = 'if.next.wallet';

export interface WalletNow {
  readonly address: string | null;
  readonly found: readonly { readonly id: string; readonly name: string }[];
}

/** The person's own wallet. It signs; it never hands its key over. */
export function createWallet() {
  const now = cell<WalletNow>({ is: 'known', value: { address: null, found: [] }, at: Date.now() });
  let wallets: readonly DiscoveredWallet[] = [];
  let held: { provider: Eip1193Provider; address: string } | null = null;
  const tell = () =>
    now.set({
      is: 'known',
      value: { address: held?.address ?? null, found: wallets.map((one) => ({ id: one.info.rdns, name: one.info.name })) },
      at: Date.now(),
    });
  const hold = (provider: Eip1193Provider, accounts: unknown): boolean => {
    const address = firstAddress(accounts)?.toLowerCase() ?? null;
    held = address ? { provider, address } : null;
    tell();
    return held !== null;
  };
  const changed = (provider: Eip1193Provider) => (accounts: unknown) => void (held?.provider === provider && hold(provider, accounts));

  async function connect(id: string, ask = true): Promise<boolean> {
    const wallet = wallets.find((one) => one.info.rdns === id);
    if (!wallet) return false;
    try {
      const accounts = await wallet.provider.request({ method: ask ? 'eth_requestAccounts' : 'eth_accounts' });
      wallet.provider.on?.('accountsChanged', changed(wallet.provider));
      const ok = hold(wallet.provider, accounts);
      if (ok) sessionStorage.setItem(REMEMBER_KEY, id);
      return ok;
    } catch {
      return false;
    }
  }

  async function sign(request: SignRequest, chainId: number): Promise<SignResult> {
    if (!held) return { status: 'failed', reason: 'not_connected', message: 'No wallet is connected.' };
    const { provider, address } = held;
    const on = await provider.request({ method: 'eth_chainId' }).then(parseChainId, () => null);
    if (on !== chainId)
      await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(chainId) }] }).catch(() => undefined);
    return runSignRequest(provider, address, request, undefined, chainId);
  }

  return {
    now,
    address: () => held?.address ?? null,
    connect: (id: string) => connect(id),
    sign,
    start: () =>
      discoverWallets(window, (found) => {
        const before = wallets.length;
        wallets = found;
        tell();
        const kept = sessionStorage.getItem(REMEMBER_KEY);
        if (!held && kept && wallets.length > before) void connect(kept, false);
      }),
  };
}
export type Wallet = ReturnType<typeof createWallet>;
