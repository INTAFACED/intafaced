import type {
  EmbeddedWalletNodeReadMethod,
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletProvider,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn } from '@intafaced/contracts/made-wallet-networks';
import { base64url } from '../../session/plain';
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

export type ClientFailure =
  | 'down'
  | 'passkey'
  | 'refused'
  | 'busy'
  | 'unsupported'
  /** The month's signatures are used up, also those kept to end things. */
  | 'spent'
  /** This person's share of them is. What only takes something away still goes. */
  | 'share_used'
  | 'chain'
  | 'in_doubt'
  /** Another one of this wallet took its number, so it never comes. */
  | 'replaced'
  /** The network takes more for it by now than it offers. */
  | 'fee_rose'
  /** Where real money is, this wallet doesn't send yet. */
  | 'real_network'
  /** It has too little of the network's own coin. */
  | 'fee'
  /** What the provider signed isn't what the person confirmed. */
  | 'not_as_shown';

export type ChainReadMethod = EmbeddedWalletNodeReadMethod;

/** Null: the node says there is nothing. Undefined: nobody answered. */
export type NodeRead = (method: ChainReadMethod, params: unknown[], chainId: number) => Promise<unknown>;

export interface WalletTransaction {
  chainId: number;
  to: string;
  data: string;
  value: string;
  nonce: number;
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
  addRecoveryPasskey(walletId: string): Promise<ClientResult<{ passkeys: number }>>;
  sendTransaction(walletId: string, transaction: WalletTransaction): Promise<SendResult>;
  /** The number that a new transaction takes. What waits doesn't follow from it. Null: nobody could say. Left out: it can only sign. */
  next?(chainId: number): Promise<number | null>;
  /** Whether something can still go in beside the next one. Null: nobody could say. */
  waits?(chainId: number): Promise<boolean | null>;
  /** What became of one whose answer got lost. Whoever hears that nothing was sent can rely on it: our service closed it. */
  became?(transaction: WalletTransaction): Promise<SendResult>;
  read(method: ChainReadMethod, params: unknown[], chainId: number): Promise<unknown>;
}

const WEBAUTHN_TIMEOUT_MS = 60_000;

function bytes(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)).buffer;
}
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));
type Transport = NonNullable<EmbeddedWalletPasskey['registration']>['transports'][number];
const TRANSPORTS: readonly string[] = ['ble', 'internal', 'nfc', 'usb', 'hybrid', 'smart-card'] satisfies readonly Transport[];
const isTransport = (t: string): t is Transport => TRANSPORTS.includes(t);
const supported = () => typeof window !== 'undefined' && window.isSecureContext && !!window.PublicKeyCredential && !!navigator.credentials;

export async function createWalletPasskey(): Promise<ClientResult<EmbeddedWalletPasskey>> {
  if (!supported()) return { ok: false, failure: 'unsupported' };
  try {
    const challenge = random(32);
    const credential = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'INTAFACED wallet' },
        user: { id: random(16), name: 'wallet', displayName: 'Your wallet' },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: WEBAUTHN_TIMEOUT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAttestationResponse))
      return { ok: false, failure: 'passkey' };
    const publicKey = credential.response.getPublicKey();
    if (!publicKey || credential.response.getPublicKeyAlgorithm() !== -7) return { ok: false, failure: 'unsupported' };
    const transports = (credential.response.getTransports?.() ?? []).filter(isTransport);
    return {
      ok: true,
      data: {
        credentialId: base64url(credential.rawId),
        publicKey: base64url(publicKey),
        algorithm: -7,
        registration: {
          challenge: base64url(challenge.buffer),
          clientDataJson: base64url(credential.response.clientDataJSON),
          attestationObject: base64url(credential.response.attestationObject),
          transports,
        },
      },
    };
  } catch {
    return { ok: false, failure: 'passkey' };
  }
}

export interface WalletAssertion {
  credentialId: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export async function assertWalletPasskey(challenge: string, allowCredentials: readonly string[]): Promise<ClientResult<WalletAssertion>> {
  if (!supported()) return { ok: false, failure: 'unsupported' };
  try {
    const credential = await navigator.credentials.get({
      publicKey: {
        challenge: bytes(challenge),
        allowCredentials: allowCredentials.map((id) => ({ type: 'public-key' as const, id: bytes(id) })),
        userVerification: 'required',
        timeout: WEBAUTHN_TIMEOUT_MS,
      },
    });
    if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse))
      return { ok: false, failure: 'passkey' };
    const r = credential.response;
    return {
      ok: true,
      data: {
        credentialId: base64url(credential.rawId),
        clientDataJSON: base64url(r.clientDataJSON),
        authenticatorData: base64url(r.authenticatorData),
        signature: base64url(r.signature),
      },
    };
  } catch {
    return { ok: false, failure: 'passkey' };
  }
}

/** What signs couldn't be loaded, so nobody was asked for a signature. */
const UNLOADED = { ok: false, failure: 'down', nothingSent: true } as const;

/** On a network where a made wallet never sends that is certain, also when nothing more could be loaded. */
const notThere = ({ chainId }: WalletTransaction): SendResult | null => (madeWalletSendsOn(chainId) ? null : NOT_THERE);

type Signs = Pick<ReturnType<typeof ownerSigner>, 'signMessage' | 'signTypedData' | 'sendTransaction'>;
/** What signs is a part of its own that comes after the page stands. Each press remembers whose visit it began in before it waits for anything. */
function signsWith(part: () => Promise<Signs>): Pick<EmbeddedWalletClient, keyof Signs> {
  const loaded = () => part().catch(() => null);
  return {
    signMessage: async (walletId, message, visit = visitNow()) => (await loaded())?.signMessage(walletId, message, visit) ?? UNLOADED,
    signTypedData: async (walletId, typedData, visit = visitNow()) =>
      (await loaded())?.signTypedData(walletId, typedData, visit) ?? UNLOADED,
    // Without that part nobody can say whether something of theirs went out before this page was loaded.
    sendTransaction: async (walletId, transaction, visit = visitNow()) =>
      notThere(transaction) ?? (await loaded())?.sendTransaction(walletId, transaction, visit) ?? LOST,
  };
}

export interface OwnerProviderWallet {
  address: string;
  providerWalletId: string;
  signerTicket?: string | undefined;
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
  const part = () => import('./wallet-door');
  return {
    next: (chainId: number) =>
      part().then(
        ({ nextNumber }) => nextNumber(here, wallet.address, chainId),
        () => null,
      ),
    waits: (chainId: number) =>
      part().then(
        ({ stillOut }) => stillOut(here, wallet.address, chainId),
        () => null,
      ),
    became: (transaction: WalletTransaction) =>
      part().then(
        ({ whatBecame }) =>
          whatBecame({ ...here, viem: defaultLoadViem }, { address: wallet.address, walletId: wallet.providerWalletId }, transaction),
        () => LOST,
      ),
  };
}

export function ownerProviderClient(
  deps: OwnerSignerDeps & { create?: typeof createWalletPasskey; loadViem?: () => Promise<Viem> } = {},
): EmbeddedWalletClient {
  const unsupported = async () => ({ ok: false as const, failure: 'unsupported' as const });
  const loadViem = deps.loadViem ? once(deps.loadViem) : defaultLoadViem;
  // It is there before anybody can press.
  if (deps.wallet) void Promise.all([loadViem(), loadSigner()]).catch(() => {});

  return {
    // Without somebody to read the network and hand it in, every transaction is turned away.
    ...(deps.door && deps.read ? {} : { signsOnly: true as const }),
    createPasskey: deps.create ?? createWalletPasskey,
    ...signsWith(async () => (await loadSigner()).ownerSigner({ assert: assertWalletPasskey, ...deps, loadViem })),
    ...asksOf(deps),
    exportKey: unsupported,
    addRecoveryPasskey: unsupported,
    read: deps.read ?? (async () => undefined),
  };
}

/** What stands for the provider where only test money is. Nobody else needs it, so it is loaded when it is asked for. */
function testClient(deps: {
  wallet: OwnerProviderWallet | null;
  ticket?: string | null;
  read?: NodeRead;
  door?: WalletDoor;
}): EmbeddedWalletClient {
  const client = () => loadTestClient().then(({ testProviderClient }) => testProviderClient(deps));
  void loadTestClient().catch(() => {});
  return {
    ...(deps.door ? {} : { signsOnly: true as const }),
    createPasskey: createWalletPasskey,
    ...signsWith(client),
    ...asksOf(deps),
    exportKey: async (walletId, visit = visitNow()) => (await client().catch(() => null))?.exportKey(walletId, visit) ?? UNLOADED,
    addRecoveryPasskey: async (walletId, visit = visitNow()) =>
      (await client().catch(() => null))?.addRecoveryPasskey(walletId, visit) ?? UNLOADED,
    read: async (...one) => (await client().catch(() => null))?.read(...one),
  };
}

export function embeddedWalletClient(
  provider: ProtocolEmbeddedWalletProvider | null,
  wallet: OwnerProviderWallet | null = null,
  read?: NodeRead,
  door?: WalletDoor,
): EmbeddedWalletClient | null {
  const sends = { wallet, ...(read ? { read } : {}), ...(door ? { door } : {}) };
  if (provider?.id === 'test' && provider.test)
    return testClient({ ...sends, ...(provider.noPasskey ? { ticket: wallet?.signerTicket ?? null } : {}) });
  if (provider?.id === 'turnkey' && !provider.test) return ownerProviderClient(sends);
  return null;
}
