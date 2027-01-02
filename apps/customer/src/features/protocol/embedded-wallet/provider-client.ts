import type {
  EmbeddedWalletAct,
  EmbeddedWalletNodeReadMethod,
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletProvider,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn } from '@intafaced/contracts/made-wallet-networks';
import { visitNow } from './leaving';
import { LOST, NOT_THERE } from './nothing-sent';
import type { ownerSigner, OwnerSignerDeps } from './owner-signer';
import type { WalletDoor } from './owner-transaction';

type Viem = typeof import('./provider-client-viem');

/** Loads it once. When that failed, the next one who needs it tries again. */
function once<T>(importer: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () =>
    (pending ??= importer().catch((err) => {
      pending = undefined;
      throw err;
    }));
}

const defaultLoadViem = once(() => import('./provider-client-viem'));
const loadSigner = once(() => import('./owner-signer'));
const loadTestClient = once(() => import('./test-provider-client'));

/** What the wallet that is open here signs with. Null until there is one. */
let signing: (() => Promise<unknown>) | null = null;
/** The same for whoever wants all of it here before the press. It fails while no such wallet is open, for one can still come. */
export const walletSignerHere = async (): Promise<unknown> => {
  if (!signing) throw new Error('no wallet of ours is open');
  return Promise.all([signing(), defaultLoadViem(), import('./wallet-door')]);
};

export type ClientFailure =
  | 'down'
  | 'passkey'
  | 'refused'
  /** The passkey they took isn't the one that opens this wallet. */
  | 'other_passkey'
  /** The device they took for a second one holds one already. */
  | 'passkey_here'
  | 'busy'
  | 'unsupported'
  /** Our till app was asked, whose window has no passkeys. */
  | 'no_passkeys'
  /** The month's signatures are used up, also those kept to end things. */
  | 'spent'
  /** This person's share of them is. What only takes something away still goes. */
  | 'share_used'
  | 'chain'
  | 'in_doubt'
  /** Another one of this wallet took its number, so it never comes. */
  | 'replaced'
  /** The same thing is signed under another number already, and there it can still go through. */
  | 'twice'
  /** Their account is paused, so this wallet gives nothing away. What only takes something back still goes. */
  | 'frozen'
  /** Nobody could say whether it is, so nothing goes either. */
  | 'freeze_unread'
  /** This one thing goes only right after signing in. */
  | 'sign_in_again'
  /** The network takes more for it by now than it offers. */
  | 'fee_rose'
  /** Where real money is, this wallet doesn't send yet. */
  | 'real_network'
  /** It has too little of the network's own coin. */
  | 'fee'
  /** What the provider signed isn't what the person confirmed. */
  | 'not_as_shown'
  /** They signed out, or the account was frozen or opened again, after they pressed. */
  | 'changed'
  /** Payments are stopped for everybody. */
  | 'stopped'
  /** They stopped payments from their wallet. */
  | 'off'
  /** More than their limit for a day lets go now. */
  | 'over_day'
  /** Nobody could say either of the two, so nothing goes. */
  | 'limit_unread';

export type ChainReadMethod = EmbeddedWalletNodeReadMethod;

/** A ticket for this one act and exactly what `hash` stands for, for whoever is signed in. Null: there is none just now. */
export type TicketFor = (act: EmbeddedWalletAct, hash: string) => Promise<string | null>;

export interface NodeAsk {
  readonly method: ChainReadMethod;
  readonly params: unknown[];
}
/** Null: the node says there is nothing. Undefined: nobody answered. */
export type NodeRead = (method: ChainReadMethod, params: unknown[], chainId: number) => Promise<unknown>;

export interface WalletTransaction {
  chainId: number;
  to: string;
  data: string;
  value: string;
  nonce: number;
  /** A stop for protected money. It waits for nothing, and takes the place of whatever has that number. */
  urgent?: true;
  /** The most the network may take for it, in the smallest unit of its own coin and written as 0x…, as the person read it. For more nothing is signed. */
  ceiling?: string;
  /** This very payment waits at the network, and the person offers more for it. It keeps its number, so only one of the two can go through. */
  raise?: true;
}

/** The earlier one that everything after it waits for. */
export interface WaitsFor {
  readonly to: string;
  readonly since: number;
  /** After this another one may take its number. */
  readonly until: number;
  /** That time is over: the next press goes out instead of it. */
  readonly instead?: true;
}
export type ClientResult<T> = { ok: true; data: T } | { ok: false; failure: ClientFailure; nothingSent?: true; waits?: WaitsFor };

declare const proven: unique symbol;
/** Nothing of this payment is out, and our service has closed it. Only `nothing-sent.ts` makes the mark. */
export interface NothingSent {
  readonly ok: false;
  readonly failure: ClientFailure;
  readonly nothingSent: true & { readonly [proven]: true };
  readonly waits?: WaitsFor;
}
/** Nobody can say yet whether it is out. `waits`: this press for it went no further because of that one. */
export interface NotKnown {
  readonly ok: false;
  readonly failure: 'down' | 'unsupported';
  readonly nothingSent?: undefined;
  readonly waits?: WaitsFor;
  /** Something else has its number, and nobody can say for certain what. On this address it can be looked up. */
  readonly look?: string;
  /** For this reason nobody offered more for it. It waits as it did before. */
  readonly unraised?: ClientFailure;
}
/** It was sent, and another one went in instead of it for good. So it is over, and still nobody may be told that nothing was sent. */
export interface NeverComes {
  readonly ok: false;
  readonly failure: 'replaced';
  readonly neverComes: true;
  readonly nothingSent?: undefined;
  readonly waits?: undefined;
}
export type SendResult = { readonly ok: true; readonly data: { readonly hash: string } } | NothingSent | NotKnown | NeverComes;

export interface EmbeddedWalletClient {
  /** It can only sign: every transaction is turned away. Left out: it sends. */
  readonly signsOnly?: true;
  createPasskey(): Promise<ClientResult<EmbeddedWalletPasskey>>;
  signMessage(walletId: string, message: string): Promise<ClientResult<{ signature: string; address: string }>>;
  signTypedData(walletId: string, typedData: unknown): Promise<ClientResult<{ signature: string; address: string }>>;
  exportKey(walletId: string): Promise<ClientResult<{ privateKey: string }>>;
  /** `added`: where that can be told. */
  addRecoveryPasskey(walletId: string): Promise<ClientResult<{ passkeys: number; added?: KnownPasskey }>>;
  /** From now on a code mailed to this address by the wallet's provider lets them back in. Null: no mail does any more. Left out: the provider mails none. */
  letMailIn?(walletId: string, mail: string | null): Promise<ClientResult<{ on: boolean }>>;
  sendTransaction(walletId: string, transaction: WalletTransaction): Promise<SendResult>;
  /**
   * The number that a new transaction takes, or with `urgent` the first one that no block has. What waits doesn't follow from it. Null: nobody could say.
   * Left out: it can only sign.
   */
  next?(chainId: number, urgent?: true): Promise<number | null>;
  /** Whether something can still go in beside what takes that number, or beside something that takes none. Null: nobody could say. */
  waits?(chainId: number, taking: number | null): Promise<boolean | null>;
  /** What became of one whose answer got lost. Whoever hears that nothing was sent can rely on it: our service closed it. */
  became?(transaction: WalletTransaction): Promise<SendResult>;
  read(method: ChainReadMethod, params: unknown[], chainId: number): Promise<unknown>;
}

export interface KnownPasskey {
  readonly credentialId: string;
  /** Whoever keeps it has a copy beside the device. Null: nobody said. */
  readonly synced: boolean | null;
}

export interface WalletAssertion {
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

/** What signs couldn't be loaded, so nobody was asked for a signature. */
const UNLOADED = { ok: false, failure: 'down', nothingSent: true } as const;

/** On a network where this wallet never sends that is certain, also when nothing more could be loaded. */
const notThere = ({ chainId }: WalletTransaction, wallet?: OwnerProviderWallet | null): SendResult | null =>
  madeWalletSendsOn(chainId) || wallet?.sendsOn?.includes(chainId) ? null : NOT_THERE;

type Signs = Pick<ReturnType<typeof ownerSigner>, 'signMessage' | 'signTypedData' | 'sendTransaction'>;
/** What signs is a part of its own that comes after the page stands. Each press remembers whose visit it began in before it waits for anything. */
function signsWith(part: () => Promise<Signs>, wallet?: OwnerProviderWallet | null): Pick<EmbeddedWalletClient, keyof Signs> {
  const loaded = () => part().catch(() => null);
  return {
    signMessage: async (walletId, message, visit = visitNow()) => (await loaded())?.signMessage(walletId, message, visit) ?? UNLOADED,
    signTypedData: async (walletId, typedData, visit = visitNow()) =>
      (await loaded())?.signTypedData(walletId, typedData, visit) ?? UNLOADED,
    // Without that part nobody can say whether something of theirs went out before this page was loaded.
    sendTransaction: async (walletId, transaction, visit = visitNow()) =>
      notThere(transaction, wallet) ?? (await loaded())?.sendTransaction(walletId, transaction, visit) ?? LOST,
  };
}

export interface OwnerProviderWallet {
  address: string;
  providerWalletId: string;
  /** The passkey that opens it, where our service noted it. */
  credentialId?: string | undefined;
  /** Networks where money is real and our service lets it send. Left out: none. */
  sendsOn?: readonly number[] | undefined;
  /** Every one that opens it, where there are more. */
  passkeys?: readonly string[] | undefined;
}

/** What our service knows of the transactions of this wallet. */
function asksOf({
  wallet,
  read,
  door,
  now = Date.now,
}: {
  wallet?: OwnerProviderWallet | null;
  read?: NodeRead;
  door?: WalletDoor;
  now?: () => number;
}): Pick<EmbeddedWalletClient, 'next' | 'waits' | 'became'> {
  if (!wallet || !read || !door) return {};
  const here = { read, door, now };
  /** For somebody who left while that part was loading it asks nothing. */
  const ask = <T>(how: (part: typeof import('./wallet-door')) => Promise<T>, unheard: T): Promise<T> => {
    const visit = visitNow();
    return import('./wallet-door').then(
      (part) => (visitNow() === visit ? how(part) : unheard),
      () => unheard,
    );
  };
  return {
    next: (chainId, urgent) => ask(({ nextNumber }) => nextNumber(here, wallet.address, chainId, urgent), null),
    waits: (chainId, taking) => ask(({ stillOut }) => stillOut(here, wallet.address, chainId, taking), null),
    became: (transaction) =>
      ask<SendResult>(
        ({ whatBecame }) =>
          whatBecame(
            { ...here, viem: defaultLoadViem },
            { address: wallet.address, walletId: wallet.providerWalletId, sendsOn: wallet.sendsOn },
            transaction,
          ),
        LOST,
      ),
  };
}

export function ownerProviderClient(
  deps: OwnerSignerDeps & { create?: EmbeddedWalletClient['createPasskey']; loadViem?: () => Promise<Viem> } = {},
): EmbeddedWalletClient {
  const loadViem = deps.loadViem ? once(deps.loadViem) : defaultLoadViem;
  const signer = async () => (await loadSigner()).ownerSigner({ ...deps, loadViem });
  // It is there before anybody can press: some browsers ask for a passkey only right after that.
  void Promise.all([loadSigner(), deps.wallet && loadViem()]).catch(() => {});

  return {
    // Without somebody to read the network and hand it in, every transaction is turned away.
    ...(deps.door && deps.read ? {} : { signsOnly: true as const }),
    createPasskey:
      deps.create ??
      (() =>
        loadSigner().then(
          ({ createWalletPasskey }) => createWalletPasskey(),
          () => UNLOADED,
        )),
    ...signsWith(signer, deps.wallet),
    ...asksOf(deps),
    exportKey: async (walletId, visit = visitNow()) => (await signer().catch(() => null))?.exportKey(walletId, visit) ?? UNLOADED,
    addRecoveryPasskey: async (walletId, visit = visitNow()) =>
      (await signer().catch(() => null))?.addRecoveryPasskey(walletId, visit) ?? UNLOADED,
    letMailIn: async (walletId, mail, visit = visitNow()) =>
      (await signer().catch(() => null))?.letMailIn(walletId, mail, visit) ?? UNLOADED,
    read: deps.read ?? (async () => undefined),
  };
}

/** What stands for the provider where only test money is. Nobody else needs it, so it is loaded when it is asked for. */
function testClient(deps: {
  wallet: OwnerProviderWallet | null;
  noPasskey: boolean;
  ticketFor?: TicketFor;
  read?: NodeRead;
  door?: WalletDoor;
}): EmbeddedWalletClient {
  const client = () => loadTestClient().then(({ testProviderClient }) => testProviderClient(deps));
  void loadTestClient().catch(() => {});
  return {
    ...(deps.door ? {} : { signsOnly: true as const }),
    createPasskey: async () => (await client().catch(() => null))?.createPasskey() ?? UNLOADED,
    ...signsWith(client),
    ...asksOf(deps),
    exportKey: async (walletId, visit = visitNow()) => (await client().catch(() => null))?.exportKey(walletId, visit) ?? UNLOADED,
    addRecoveryPasskey: async (walletId, visit = visitNow()) =>
      (await client().catch(() => null))?.addRecoveryPasskey(walletId, visit) ?? UNLOADED,
    read: async (...one) => (await client().catch(() => null))?.read(...one),
  };
}

/** Whoever hands in for a wallet says who writes its tickets too: without one the TEST wallet signs nothing. Without either it only reads. */
export type WalletWays =
  readonly [read?: NodeRead] | readonly [read: NodeRead | undefined, door: WalletDoor | undefined, ticketFor: TicketFor | undefined];

export function embeddedWalletClient(
  provider: ProtocolEmbeddedWalletProvider | null,
  wallet: OwnerProviderWallet | null = null,
  ...[read, door, ticketFor]: WalletWays
): EmbeddedWalletClient | null {
  const sends = { wallet, ...(read ? { read } : {}), ...(door ? { door } : {}) };
  if (provider) signing = provider.test ? loadTestClient : loadSigner;
  if (provider?.id === 'test' && provider.test)
    return testClient({ ...sends, noPasskey: provider.noPasskey === true, ...(ticketFor ? { ticketFor } : {}) });
  if (provider?.id === 'turnkey' && !provider.test) return ownerProviderClient(sends);
  return null;
}
