import { discoverWallets, firstAddress, parseChainId, toHexChainId, type DiscoveredWallet } from '../../../shared/eip1193';
import { APP_CHAIN_ID } from './eip1193';
import { addable, isUnknownChain } from './networks';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { remember, remembered, RESTORE_TIMEOUT_MS } from './remembered';

export type WalletStatus = 'restoring' | 'disconnected' | 'connecting' | 'connected';
/** The key of the sentence that says what went wrong, in the wallet's own words. */
export type ConnectionProblem = 'connectNoAccount' | 'connectRejected' | 'connectFailed' | 'switchFailed';
export interface Connection {
  readonly status: WalletStatus;
  readonly wallets: DiscoveredWallet[];
  readonly connected: DiscoveredWallet | null;
  /** The one that is being asked right now. */
  readonly connecting?: DiscoveredWallet | null;
  readonly address: string | null;
  readonly chainId: number | null;
  readonly problem: ConnectionProblem | null;
}
/** Why a request the person has not answered yet can't be signed any more. */
export type Overtaken = 'left' | 'other chain';

/** So long a wallet may think about its networks before it is asked to connect all the same. */
const KNOWS_MS = 3_000;
/**
 * MetaMask (seen in 13.61.1) lets a page in on the networks it knows at that moment. One that it learns afterwards takes a second yes to the same page before
 * it signs anything there. So whoever comes for the first time is given ours first: both yeses are needed anyway, and then the second one covers both.
 * A network it knows already is switched to without a question.
 */
async function knowsOurs({ info, provider }: DiscoveredWallet): Promise<void> {
  const network = addable(APP_CHAIN_ID);
  if (!network || !info.rdns.startsWith('io.metamask')) return;
  let late: ReturnType<typeof setTimeout> | undefined;
  const soon = <T>(what: Promise<T>): Promise<T | 'late'> =>
    Promise.race([what, new Promise<'late'>((go) => (late = setTimeout(go, KNOWS_MS, 'late')))]).finally(() => clearTimeout(late));
  const unknown = await soon(
    (async () => {
      if (firstAddress(await provider.request({ method: 'eth_accounts' }))) return false;
      return await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: network.chainId }] }).then(
        () => false,
        (error: unknown) => isUnknownChain(error),
      );
    })().catch(() => false),
  );
  // Their no is to the network alone, so they are still asked whether this page may come in.
  if (unknown === true) await provider.request({ method: 'wallet_addEthereumChain', params: [network] }).catch(() => undefined);
}

const NOTHING_HELD = { connected: null, connecting: null, address: null, chainId: null } as const;

/** The wallet this tab is connected to: finding it, connecting it, and connecting it again after a reload. No drawing. */
export function createWalletConnection(
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | undefined,
  { discovery = true }: { discovery?: boolean } = {},
) {
  let state: Connection = { status: remembered(store) ? 'restoring' : 'disconnected', wallets: [], problem: null, ...NOTHING_HELD };
  let discovered = !discovery;
  let restoreStarted = false;
  let turn = 0;
  let notComingBack = false;
  let running: (() => void) | null = null;
  let unwatch: (() => void) | null = null;
  const listeners = new Set<() => void>();
  const overtaken = new Set<(why: Overtaken) => void>();
  const waiting = new Set<() => void>();
  /** Wallets that were asked to connect and haven't answered. A locked one waits for its person, who may press again meanwhile: that is the same question. */
  const asked = new Map<DiscoveredWallet['provider'], Promise<unknown>>();
  const askOnce = (wallet: DiscoveredWallet): Promise<unknown> => {
    const { provider } = wallet,
      open = asked.get(provider);
    if (open) return open;
    const answer = knowsOurs(wallet)
      .then(() => {
        // They went to another wallet meanwhile: this one has nothing left to ask them.
        if (state.connecting?.provider !== provider) throw new Error('another wallet was chosen');
        return provider.request({ method: 'eth_requestAccounts' });
      })
      .finally(() => asked.delete(provider));
    asked.set(provider, answer);
    return answer;
  };

  const stopWaiting = () => {
    for (const settled of waiting) settled();
  };
  const set = (next: Partial<Connection>) => {
    const before = state;
    state = { ...state, ...next };
    if (state.connected?.provider !== before.connected?.provider) watchProvider();
    for (const listener of listeners) listener();
  };
  const overtake = (why: Overtaken) => {
    for (const listener of overtaken) listener(why);
  };

  function watchProvider() {
    unwatch?.();
    unwatch = null;
    const provider = running ? state.connected?.provider : undefined;
    if (!provider?.on) return;
    const onAccounts = (accounts: unknown) => {
      overtake('left');
      const address = firstAddress(accounts);
      if (address) set({ address });
      else disconnect();
    };
    const onChain = (chain: unknown) => {
      overtake('other chain');
      set({ chainId: parseChainId(chain) });
    };
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    unwatch = () => {
      provider.removeListener?.('accountsChanged', onAccounts);
      provider.removeListener?.('chainChanged', onChain);
    };
  }

  function adopt(wallet: DiscoveredWallet, accounts: unknown, chain: unknown) {
    const address = firstAddress(accounts);
    set({
      connected: address ? wallet : null,
      connecting: null,
      address,
      chainId: parseChainId(chain),
      status: address ? 'connected' : 'disconnected',
    });
    stopWaiting();
  }

  function disconnect() {
    turn += 1;
    remember(store, null);
    set({ status: 'disconnected', ...NOTHING_HELD });
    stopWaiting();
    overtake('left');
  }

  /** After a reload the wallet is found again, or it isn't there any more. */
  function restore() {
    if (restoreStarted || (state.status !== 'restoring' && state.status !== 'disconnected')) return;
    const rdns = remembered(store);
    const wallet = rdns ? state.wallets.find((entry) => entry.info.rdns === rdns) : undefined;
    if (!wallet) {
      if (state.status === 'restoring' && discovered) set({ status: 'disconnected' });
      return;
    }
    restoreStarted = true;
    void bringBack(wallet);
  }

  async function bringBack(wallet: DiscoveredWallet) {
    const at = turn;
    let answered = false;
    const over = () => answered || turn !== at;
    const gaveUp = () => {
      notComingBack = true;
      set({ status: 'disconnected' });
      stopWaiting();
    };
    const unanswered = setTimeout(() => {
      if (!over()) gaveUp();
      answered = true;
    }, RESTORE_TIMEOUT_MS);
    try {
      const [accounts, chain] = await Promise.all([
        wallet.provider.request({ method: 'eth_accounts' }),
        wallet.provider.request({ method: 'eth_chainId' }).catch(() => null),
      ]);
      if (over()) return;
      if (firstAddress(accounts)) return adopt(wallet, accounts, chain);
      remember(store, null);
      gaveUp();
    } catch {
      if (!over()) gaveUp();
    } finally {
      answered = true;
      clearTimeout(unanswered);
    }
  }

  function start() {
    if (running) return;
    const stops: (() => void)[] = [];
    running = () => stops.forEach((stop) => stop());
    watchProvider();
    if (discovery && typeof window !== 'undefined') {
      const all = () => {
        discovered = true;
        restore();
      };
      stops.push(
        discoverWallets(window, (wallets) => {
          set({ wallets });
          restore();
        }),
      );
      if (document.readyState === 'complete') all();
      else {
        window.addEventListener('load', all, { once: true });
        stops.push(() => window.removeEventListener('load', all));
      }
    } else {
      discovered = true;
      restore();
    }
  }

  function stop() {
    running?.();
    running = null;
    watchProvider();
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Hears when a request that is still open has lost its wallet, its account or its network. */
    onOvertaken(listener: (why: Overtaken) => void) {
      overtaken.add(listener);
      return () => void overtaken.delete(listener);
    },
    start,
    stop,
    /** Somebody else may sit here next: no wallet of this person stays, connected or in the list, and the browser is asked again for its own. */
    startAfresh() {
      const on = running !== null;
      stop();
      disconnect();
      set({ wallets: [] });
      if (on) start();
    },
    async connect(wallet: DiscoveredWallet) {
      turn += 1;
      // Another one was asked since, or all was closed: what this one still answers is no longer meant for whoever sits here.
      const at = turn;
      notComingBack = false;
      restoreStarted = true;
      set({ problem: null, status: 'connecting', connecting: wallet });
      try {
        const accounts = await askOnce(wallet);
        const chain = await wallet.provider.request({ method: 'eth_chainId' });
        if (turn !== at) return;
        adopt(wallet, accounts, chain);
        if (firstAddress(accounts)) remember(store, wallet.info.rdns);
        else set({ problem: 'connectNoAccount' });
      } catch (error) {
        if (turn !== at) return;
        const rejected = typeof error === 'object' && error !== null && (error as { code?: number }).code === 4001;
        set({ status: 'disconnected', connecting: null, problem: rejected ? 'connectRejected' : 'connectFailed' });
      }
    },
    disconnect,
    async switchNetwork(chainId: number) {
      const { connected } = state;
      if (!connected) return;
      set({ problem: null });
      const request: typeof connected.provider.request = (asked) => connected.provider.request(asked);
      const ask = () => request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(chainId) }] });
      try {
        // A wallet that never heard of the network is given it, and most of them then ask to switch in the same breath.
        await ask().catch(async (error: unknown) => {
          const network = isUnknownChain(error) ? addable(chainId) : null;
          if (!network) throw error;
          await request({ method: 'wallet_addEthereumChain', params: [network] });
          if (parseChainId(await request({ method: 'eth_chainId' })) !== chainId) await ask();
        });
        const now = parseChainId(await request({ method: 'eth_chainId' }));
        if (state.connected?.provider === connected.provider) set({ chainId: now });
      } catch {
        set({ problem: 'switchFailed' });
      }
    },
    /** What the wallet itself says its network is now. */
    holdChain: (chain: unknown) => set({ chainId: parseChainId(chain) }),
    /** The person's own made wallet comes back by itself after a reload: wait for it, but not for ever. */
    async ownWalletBack(): Promise<void> {
      if (state.connected || notComingBack || remembered(store) !== EMBEDDED_WALLET_RDNS) return;
      await new Promise<void>((resolve) => {
        const settled = () => {
          clearTimeout(tooLong);
          waiting.delete(settled);
          resolve();
        };
        const tooLong = setTimeout(settled, RESTORE_TIMEOUT_MS);
        waiting.add(settled);
      });
    },
  };
}
