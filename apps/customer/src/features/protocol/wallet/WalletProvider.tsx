import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Dialog } from '../volt/parts';
import { useCommandValue } from '../../../shared/command-values';
import { useIdleTimeout } from '../../../shared/idle';
import { useMounted, useWhenSet } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { useDiscoveredWallets } from '../../../shared/wallet-discovery';
import { useWalletEvents } from '../../../shared/wallet-events';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { walletCopy } from './copy';
import { parseReceipt, type ChainReceipt, type ReadReceipt } from './receipt';
import {
  APP_CHAIN_ID,
  chainGuard,
  describeRequest,
  payloadText,
  refuseReason,
  firstAddress,
  isRejection,
  parseChainId,
  runSignRequest,
  SIGN_TIMEOUT_MS,
  toHexChainId,
  type ChainGuard,
  type DiscoveredWallet,
  type SignRequest,
  type SignResult,
  type TypedDataDocument,
} from './eip1193';

export const RESTORE_TIMEOUT_MS = 5_000;
const REMEMBER_KEY = 'if.web3.wallet';
let rememberedInPageForBlockedStorage: string | null = null;
function remembered(store: Pick<Storage, 'getItem'> | undefined): string | null {
  if (!store) return rememberedInPageForBlockedStorage;
  try {
    return store.getItem(REMEMBER_KEY);
  } catch {
    return rememberedInPageForBlockedStorage;
  }
}
function remember(store: Pick<Storage, 'setItem' | 'removeItem'> | undefined, rdns: string | null) {
  rememberedInPageForBlockedStorage = rdns;
  try {
    if (rdns) store?.setItem(REMEMBER_KEY, rdns);
    else store?.removeItem(REMEMBER_KEY);
  } catch {}
}
function browserStore(): Storage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}

export type ReadMethod =
  | 'eth_blockNumber'
  | 'eth_getBlockByNumber'
  | 'eth_getBalance'
  | 'eth_call'
  | 'eth_getTransactionCount'
  | 'eth_estimateGas'
  | 'eth_gasPrice';
const READ_METHODS: ReadonlySet<string> = new Set<ReadMethod>([
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
]);
type TransactionRequest = Extract<SignRequest, { kind: 'transaction' }>;
export type SequenceStep =
  | { label: string; request: TransactionRequest }
  | { label: string; sign: TypedDataDocument }
  | {
      label: string;
      preview: string;
      prepare: (signatures: string[]) => Promise<{ ok: true; request: TransactionRequest } | { ok: false; message: string }>;
    };
export interface Sequence {
  title: string;
  steps: SequenceStep[];
  facts?: Array<{ label: string; value: string }>;
  chainId?: number;
}
export type SequenceResult =
  | { status: 'sent'; hashes: string[]; signatures?: string[] }
  | { status: 'rejected'; sent: string[] }
  | { status: 'failed'; step: number; sent: string[]; message: string; reverted?: boolean };
const STEP_MINED_TIMEOUT_MS = 120_000;

export type WalletStatus = 'restoring' | 'disconnected' | 'connecting' | 'connected';
export interface WalletState {
  status: WalletStatus;
  wallets: DiscoveredWallet[];
  connected: DiscoveredWallet | null;
  address: string | null;
  chainId: number | null;
  guard: ChainGuard | null;
  problem: string | null;
}
export interface WalletApi extends WalletState {
  connect(wallet: DiscoveredWallet): Promise<void>;
  disconnect(): void;
  switchNetwork(): Promise<void>;
  sign(request: SignRequest): Promise<SignResult>;
  call(to: string, data: string): Promise<string | null>;
  read(method: ReadMethod, params: unknown[]): Promise<unknown>;
  receipt: ReadReceipt;
  sendSequence(sequence: Sequence): Promise<SequenceResult>;
  code(address: string): Promise<string | null>;
  idleMinutes: number | null;
  setIdleMinutes(minutes: number | null): void;
}

const empty: WalletApi = {
  status: 'disconnected',
  wallets: [],
  connected: null,
  address: null,
  chainId: null,
  guard: null,
  problem: null,
  connect: async () => undefined,
  disconnect: () => undefined,
  switchNetwork: async () => undefined,
  sign: async () => ({ status: 'failed', reason: 'not_connected', message: 'No wallet is connected.' }),
  read: async () => null,
  receipt: async () => null,
  sendSequence: async () => ({ status: 'failed', step: 0, sent: [], message: 'No wallet is connected.' }),
  call: async () => null,
  code: async () => null,
  idleMinutes: null,
  setIdleMinutes: () => undefined,
};
const Context = createContext<WalletApi>(empty);
const TestOverrideContext = createContext<WalletApi | null>(null);
export const useWallet = (): WalletApi => useContext(Context);

export function TestWalletProvider({
  value = {},
  children,
}: {
  value?: Partial<WalletApi> | Record<string, unknown>;
  children: ReactNode;
}) {
  const merged: WalletApi = Object.assign({}, empty, value);
  return (
    <TestOverrideContext.Provider value={merged}>
      <Context.Provider value={merged}>{children}</Context.Provider>
    </TestOverrideContext.Provider>
  );
}

export function WalletGate({ children }: { children: ReactNode }) {
  const { status } = useWallet();
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  return status === 'restoring' ? (
    <p className="lt-hint" role="status" aria-busy="true" data-wallet="restoring">
      {t('restoring')}
    </p>
  ) : (
    children
  );
}

type Held = Pick<WalletState, 'connected' | 'address' | 'chainId'>;
const NOTHING_HELD: Held = { connected: null, address: null, chainId: null };
type Signer = { wallet: DiscoveredWallet; account: string; chainId: number | null };

interface PendingSequence {
  sequence: Sequence;
  account: string;
  chainId: number;
  resolve: (result: SequenceResult) => void;
  run: () => Promise<SequenceResult>;
  started?: boolean;
}

export type MinedOutcome = ChainReceipt | { status: 'timeout' };

export async function waitMined(
  readReceipt: ReadReceipt,
  hash: string,
  timeoutMs: number,
  stopped: () => boolean = () => false,
): Promise<MinedOutcome> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until && !stopped()) {
    try {
      const receipt = await readReceipt(hash);
      if (receipt) return receipt;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { status: 'timeout' };
}

interface Pending {
  request: SignRequest;
  account: string;
  chainId: number;
  resolve: (result: SignResult) => void;
  run: () => Promise<SignResult>;
  started?: boolean;
}

type WalletProviderProps = {
  children: ReactNode;
  discovery?: boolean;
  gate?: boolean;
  scope?: string;
  chainId?: number;
};

export function WalletProvider(props: WalletProviderProps) {
  const override = useContext(TestOverrideContext);
  if (override) return <Context.Provider value={override}>{props.children}</Context.Provider>;
  return <LiveWalletProvider {...props} />;
}

function LiveWalletProvider({ children, discovery = true, scope, chainId: configured = APP_CHAIN_ID, gate = true }: WalletProviderProps) {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const store = useMemo(browserStore, []);
  const [status, setStatus] = useState<WalletStatus>(() => (remembered(store) ? 'restoring' : 'disconnected'));
  const { wallets, discovered } = useDiscoveredWallets(discovery);
  const [connected, setConnected] = useState<DiscoveredWallet | null>(null);
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [sequence, setSequence] = useState<PendingSequence | null>(null);
  const [idleMinutes, setIdleMinutes] = useState<number | null>(null);
  const [restoreStarted, setRestoreStarted] = useState(false);
  const restored = useRef(false);
  const live = useRef<Held>(NOTHING_HELD);
  const turn = useRef(0);
  const notComingBack = useRef(false);
  const waitingForWallet = useRef(new Set<() => void>());
  const mounted = useMounted();
  const scopeNow = useRef(scope);
  scopeNow.current = scope;

  const stopWaiting = useCallback(() => {
    for (const settled of waitingForWallet.current) settled();
  }, []);
  const hold = useCallback(
    (next: Held) => {
      live.current = next;
      setConnected(next.connected);
      setAddress(next.address);
      setChainId(next.chainId);
      stopWaiting();
    },
    [stopWaiting],
  );
  const holdChain = useCallback((chain: unknown) => {
    live.current = { ...live.current, chainId: parseChainId(chain) };
    setChainId(live.current.chainId);
  }, []);

  const adopt = useCallback(
    (wallet: DiscoveredWallet, accounts: unknown, chain: unknown) => {
      const next = firstAddress(accounts);
      hold({ connected: next ? wallet : null, address: next, chainId: parseChainId(chain) });
      setStatus(next ? 'connected' : 'disconnected');
    },
    [hold],
  );

  const disconnect = useCallback(() => {
    turn.current += 1;
    setStatus('disconnected');
    remember(store, null);
    hold(NOTHING_HELD);
    setPending((current) => {
      current?.resolve({ status: 'rejected' });
      return null;
    });
    setSequence((current) => {
      current?.resolve({ status: 'rejected', sent: [] });
      return null;
    });
  }, [hold, store]);

  const connect = useCallback(
    async (wallet: DiscoveredWallet) => {
      turn.current += 1;
      notComingBack.current = false;
      restored.current = true;
      setRestoreStarted(true);
      setProblem(null);
      setStatus('connecting');
      try {
        const accounts = await wallet.provider.request({ method: 'eth_requestAccounts' });
        const chain = await wallet.provider.request({ method: 'eth_chainId' });
        adopt(wallet, accounts, chain);
        if (firstAddress(accounts)) remember(store, wallet.info.rdns);
        else setProblem(t('connectNoAccount'));
      } catch (error) {
        setStatus('disconnected');
        const rejected = typeof error === 'object' && error !== null && (error as { code?: number }).code === 4001;
        setProblem(rejected ? t('connectRejected') : t('connectFailed'));
      }
    },
    [adopt, store, t],
  );

  const stillToRestore = !restoreStarted && (status === 'restoring' || status === 'disconnected');
  const rememberedRdns = stillToRestore ? remembered(store) : null;
  const restoreFrom = rememberedRdns ? (wallets.find((entry) => entry.info.rdns === rememberedRdns) ?? null) : null;
  if (stillToRestore && status === 'restoring' && !restoreFrom && discovered) setStatus('disconnected');
  useWhenSet(restoreFrom, (wallet) => {
    if (restored.current) return;
    restored.current = true;
    setRestoreStarted(true);
    const at = turn.current;
    let answered = false;
    const over = () => answered || turn.current !== at;
    const gaveUp = () => {
      notComingBack.current = true;
      setStatus('disconnected');
      stopWaiting();
    };
    const unanswered = setTimeout(() => {
      if (!over()) gaveUp();
      answered = true;
    }, RESTORE_TIMEOUT_MS);
    void (async () => {
      try {
        const accounts = await wallet.provider.request({ method: 'eth_accounts' });
        const chain = firstAddress(accounts) ? await wallet.provider.request({ method: 'eth_chainId' }) : null;
        if (over()) return;
        if (!firstAddress(accounts)) {
          remember(store, null);
          return gaveUp();
        }
        adopt(wallet, accounts, chain);
      } catch {
        if (!over()) gaveUp();
      } finally {
        answered = true;
        clearTimeout(unanswered);
      }
    })();
  });

  const [scopeSeen, setScopeSeen] = useState(scope);
  if (scopeSeen !== scope) {
    setScopeSeen(scope);
    if (pending) {
      pending.started = true;
      pending.resolve({ status: 'rejected' });
      setPending(null);
    }
    if (sequence) {
      sequence.started = true;
      sequence.resolve({ status: 'rejected', sent: [] });
      setSequence(null);
    }
  }

  const closeOpenRequest = (result: SignResult) => {
    setPending((current) => {
      current?.resolve(result);
      return null;
    });
    setSequence((current) => {
      current?.resolve(
        result.status === 'failed' ? { status: 'failed', step: 0, sent: [], message: result.message } : { status: 'rejected', sent: [] },
      );
      return null;
    });
  };
  const onAccounts = (accounts: unknown) => {
    closeOpenRequest({ status: 'rejected' });
    if (!firstAddress(accounts)) disconnect();
    else {
      live.current = { ...live.current, address: firstAddress(accounts) };
      setAddress(live.current.address);
    }
  };
  const onChain = (chain: unknown) => {
    closeOpenRequest({ status: 'failed', reason: 'chain_mismatch', message: t('signWrongNetwork') });
    holdChain(chain);
  };
  useWalletEvents(connected?.provider, { accountsChanged: onAccounts, chainChanged: onChain });

  useIdleTimeout(status === 'connected' && idleMinutes !== null ? idleMinutes * 60_000 : null, disconnect);

  const switchNetwork = useCallback(async () => {
    if (!connected) return;
    setProblem(null);
    try {
      await connected.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(configured) }] });
      holdChain(await connected.provider.request({ method: 'eth_chainId' }));
    } catch {
      setProblem(t('switchFailed'));
    }
  }, [connected, configured, holdChain, t]);
  useWhenSet(connected?.info.rdns === EMBEDDED_WALLET_RDNS ? configured : null, () => void switchNetwork());

  const connectedOrOwnWalletOnceBack = useCallback(async (): Promise<Signer | 'left' | null> => {
    if (connected && address) return { wallet: connected, account: address, chainId };
    if (!live.current.connected && !notComingBack.current && remembered(store) === EMBEDDED_WALLET_RDNS)
      await new Promise<void>((resolve) => {
        const settled = () => {
          clearTimeout(tooLong);
          waitingForWallet.current.delete(settled);
          resolve();
        };
        const tooLong = setTimeout(settled, RESTORE_TIMEOUT_MS);
        waitingForWallet.current.add(settled);
      });
    if (!mounted.current || scopeNow.current !== scope) return 'left';
    const now = live.current;
    if (!now.connected || !now.address || now.connected.info.rdns !== EMBEDDED_WALLET_RDNS) return null;
    return { wallet: now.connected, account: now.address, chainId: now.chainId };
  }, [connected, address, chainId, mounted, scope, store]);

  const sign = useCallback(
    async (request: SignRequest): Promise<SignResult> => {
      const by = await connectedOrOwnWalletOnceBack();
      if (by === 'left') return { status: 'rejected' };
      if (!by) return { status: 'failed', reason: 'not_connected', message: t('signNotConnected') };
      const { wallet, account, chainId } = by;
      const refused = refuseReason(request);
      if (refused) return { status: 'failed', reason: 'invalid_request', message: `${refused} Nothing was signed or sent.` };
      if (!chainGuard(chainId, configured).ok) return { status: 'failed', reason: 'chain_mismatch', message: t('signWrongNetwork') };
      return new Promise<SignResult>((resolve) => {
        setPending({
          request,
          account,
          chainId: chainId ?? configured,
          resolve,
          run: () => runSignRequest(wallet.provider, account, request, SIGN_TIMEOUT_MS, configured),
        });
      });
    },
    [connectedOrOwnWalletOnceBack, configured, t],
  );

  const call = useCallback(
    async (to: string, data: string): Promise<string | null> => {
      if (!connected) return null;
      try {
        const result = await connected.provider.request({ method: 'eth_call', params: [{ to, data }, 'latest'] });
        return typeof result === 'string' && /^0x([0-9a-fA-F]{2})*$/.test(result) ? result : null;
      } catch {
        return null;
      }
    },
    [connected],
  );

  const code = useCallback(
    async (target: string): Promise<string | null> => {
      if (!connected) return null;
      try {
        const result = await connected.provider.request({ method: 'eth_getCode', params: [target, 'latest'] });
        return typeof result === 'string' && /^0x[0-9a-fA-F]*$/.test(result) ? result : null;
      } catch {
        return null;
      }
    },
    [connected],
  );

  const read = useCallback(
    async (method: ReadMethod, params: unknown[]): Promise<unknown> => {
      if (!connected || !READ_METHODS.has(method)) return null;
      try {
        return await connected.provider.request({ method, params });
      } catch {
        return null;
      }
    },
    [connected],
  );

  const receipt = useCallback(
    async (hash: string): Promise<ChainReceipt | null> => {
      if (!connected) return null;
      try {
        return parseReceipt(await connected.provider.request({ method: 'eth_getTransactionReceipt', params: [hash] }));
      } catch {
        return null;
      }
    },
    [connected],
  );

  const sendSequence = useCallback(
    async (next: Sequence): Promise<SequenceResult> => {
      const by = next.steps.length === 0 ? null : await connectedOrOwnWalletOnceBack();
      if (by === 'left') return { status: 'rejected', sent: [] };
      if (!by) return { status: 'failed', step: 0, sent: [], message: t('signNotConnected') };
      const { wallet, account, chainId } = by;
      for (const step of next.steps) {
        const refused =
          'request' in step
            ? refuseReason(step.request)
            : 'sign' in step
              ? refuseReason({ kind: 'typedData', typedData: step.sign })
              : null;
        if (refused) return { status: 'failed', step: 0, sent: [], message: `${refused} Nothing was signed or sent.` };
      }
      if (!chainGuard(chainId, configured).ok) return { status: 'failed', step: 0, sent: [], message: t('signWrongNetwork') };
      const target = next.chainId ?? configured;
      return new Promise<SequenceResult>((resolve) => {
        setSequence({
          sequence: next,
          account,
          chainId: next.chainId ?? chainId ?? configured,
          resolve,
          run: async () => {
            if (target === configured) return runSteps();
            try {
              await wallet.provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(target) }] });
            } catch (error) {
              if (isRejection(error)) return { status: 'rejected', sent: [] };
              return { status: 'failed', step: 0, sent: [], message: t('switchFailed') };
            }
            try {
              return await runSteps();
            } finally {
              await wallet.provider
                .request({ method: 'wallet_switchEthereumChain', params: [{ chainId: toHexChainId(configured) }] })
                .catch(() => undefined);
              holdChain(await wallet.provider.request({ method: 'eth_chainId' }).catch(() => null));
            }
          },
        });
        const runSteps = async (): Promise<SequenceResult> => {
          const sent: string[] = [];
          const signatures: string[] = [];
          for (const [index, step] of next.steps.entries()) {
            if ('sign' in step) {
              const signed = await runSignRequest(
                wallet.provider,
                account,
                { kind: 'typedData', typedData: step.sign },
                SIGN_TIMEOUT_MS,
                target,
              );
              if (signed.status === 'rejected') return { status: 'rejected', sent };
              if (signed.status !== 'signed')
                return {
                  status: 'failed',
                  step: index,
                  sent,
                  message: signed.status === 'failed' ? signed.message : t('signNotConnected'),
                };
              signatures.push(signed.signature);
              continue;
            }
            let request: TransactionRequest;
            if ('prepare' in step) {
              const built = await step.prepare([...signatures]);
              if (!built.ok) return { status: 'failed', step: index, sent, message: built.message };
              const refused = refuseReason(built.request);
              if (refused) return { status: 'failed', step: index, sent, message: `${refused} Nothing was signed or sent.` };
              request = built.request;
            } else request = step.request;
            const result = await runSignRequest(wallet.provider, account, request, SIGN_TIMEOUT_MS, target);
            if (result.status === 'rejected') return { status: 'rejected', sent };
            if (result.status !== 'sent')
              return {
                status: 'failed',
                step: index,
                sent,
                message: result.status === 'failed' ? result.message : t('signNotConnected'),
              };
            sent.push(result.hash);
            if (index === next.steps.length - 1) break;
            const provider = wallet.provider;
            const mined = await waitMined(
              async (hash) => parseReceipt(await provider.request({ method: 'eth_getTransactionReceipt', params: [hash] })),
              result.hash,
              STEP_MINED_TIMEOUT_MS,
            );
            if (mined.status !== 'success')
              return {
                status: 'failed',
                step: index,
                sent,
                reverted: mined.status === 'reverted',
                message: t(mined.status === 'reverted' ? 'seqReverted' : 'seqNotMined'),
              };
          }
          return { status: 'sent', hashes: sent, signatures };
        };
      });
    },
    [connectedOrOwnWalletOnceBack, configured, holdChain, t],
  );

  const api: WalletApi = {
    status,
    wallets,
    connected,
    address,
    chainId,
    guard: status === 'connected' ? chainGuard(chainId, configured) : null,
    problem,
    connect,
    disconnect,
    switchNetwork,
    sign,
    call,
    read,
    receipt,
    sendSequence,
    code,
    idleMinutes,
    setIdleMinutes,
  };
  const accountScreen = scope === 'home' || scope === 'assets' || scope === '/wallet';
  useCommandValue('wallet', accountScreen && connected && api.guard?.ok && status === 'connected' ? address : null);
  return (
    <Context.Provider value={api}>
      {gate ? <WalletGate>{children}</WalletGate> : children}
      {sequence && (
        <SequenceSheet
          sequence={sequence.sequence}
          account={sequence.account}
          chainId={sequence.chainId}
          onCancel={() => {
            sequence.resolve({ status: 'rejected', sent: [] });
            setSequence(null);
          }}
          onContinue={async () => {
            const current = sequence;
            if (current.started) return;
            current.started = true;
            setSequence(null);
            current.resolve(await current.run());
          }}
        />
      )}
      {pending && (
        <SignSheet
          request={pending.request}
          account={pending.account}
          chainId={pending.chainId}
          onCancel={() => {
            pending.started = true;
            pending.resolve({ status: 'rejected' });
            setPending(null);
          }}
          onContinue={async () => {
            const current = pending;
            if (current.started) return;
            current.started = true;
            setPending(null);
            current.resolve(await current.run());
          }}
        />
      )}
    </Context.Provider>
  );
}

function SignSheet({
  request,
  account,
  chainId,
  onCancel,
  onContinue,
}: {
  request: SignRequest;
  account: string;
  chainId: number;
  onCancel: () => void;
  onContinue: () => void;
}) {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const facts = describeRequest(request, account);
  return (
    <Dialog
      sheet="sign"
      title={t('sheetTitle')}
      onClose={onCancel}
      footer={
        <>
          <Button tone="secondary" onClick={onCancel}>
            {t('sheetCancel')}
          </Button>
          <Button tone="primary" onClick={onContinue}>
            {t('sheetContinue')}
          </Button>
        </>
      }
    >
      {request.kind === 'typedData' && request.purpose ? <h3>{request.purpose}</h3> : null}
      <p>{t(request.kind === 'transaction' ? 'sheetSends' : request.kind === 'message' ? 'sheetSignsMessage' : 'sheetSignsData')}</p>
      <dl className="lt-kv">
        <div>
          <dt>{t('fact_account')}</dt>
          <dd className="lt-mono">{account}</dd>
        </div>
        <div>
          <dt>{t('fact_network')}</dt>
          <dd>{chainId}</dd>
        </div>
        {facts.map((fact, index) => (
          <div key={`${fact.label}:${index}`}>
            <dt>{t(`fact_${fact.label}`)}</dt>
            <dd className="lt-mono">{fact.own ? `${fact.value} (${t('fact_ownWallet')})` : fact.value}</dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>{t('sheetExact')}</summary>
        <pre className="lt-code lt-wrap" data-sheet-payload>
          {payloadText(request, account, chainId)}
        </pre>
      </details>
      <p className="lt-hint">
        {t(request.kind === 'transaction' ? 'sheetMovesFunds' : request.kind === 'message' ? 'sheetMovesNothing' : 'sheetMayAuthorise')}
      </p>
    </Dialog>
  );
}

function SequenceSheet({
  sequence,
  account,
  chainId,
  onCancel,
  onContinue,
}: {
  sequence: Sequence;
  account: string;
  chainId: number;
  onCancel: () => void;
  onContinue: () => void;
}) {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  return (
    <Dialog
      sheet="sequence"
      title={t('sheetTitle')}
      onClose={onCancel}
      footer={
        <>
          <Button tone="secondary" onClick={onCancel}>
            {t('sheetCancel')}
          </Button>
          <Button tone="primary" onClick={onContinue}>
            {t('sheetContinue')}
          </Button>
        </>
      }
    >
      <p>
        {sequence.steps.some((step) => 'sign' in step)
          ? t('seqSignsAndSends', {
              signs: String(sequence.steps.filter((step) => 'sign' in step).length),
              count: String(sequence.steps.filter((step) => !('sign' in step)).length),
            })
          : t('seqSends', { count: String(sequence.steps.length) })}
      </p>
      <dl className="lt-kv">
        <div>
          <dt>{t('fact_account')}</dt>
          <dd className="lt-mono">{account}</dd>
        </div>
        <div>
          <dt>{t('fact_network')}</dt>
          <dd>{chainId}</dd>
        </div>
        {(sequence.facts ?? []).map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd className="lt-mono">{fact.value}</dd>
          </div>
        ))}
      </dl>
      <ol aria-label={sequence.title}>
        {sequence.steps.map((step, index) => (
          <li key={index}>{step.label}</li>
        ))}
      </ol>
      <details>
        <summary>{t('sheetExact')}</summary>
        {sequence.steps.map((step, index) => (
          <pre key={index} className="lt-code lt-wrap" data-sheet-payload>
            {'request' in step
              ? payloadText(step.request, account, chainId)
              : 'sign' in step
                ? payloadText({ kind: 'typedData', typedData: step.sign }, account, chainId)
                : step.preview}
          </pre>
        ))}
      </details>
      <p className="lt-hint">{t('sheetMovesFunds')}</p>
    </Dialog>
  );
}
