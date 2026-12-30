import type {
  EmbeddedWalletNodeReadMethod,
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletProvider,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { base64url } from '../../session/plain';
import { visitNow } from './leaving';
import type { OwnerSignerDeps } from './owner-signer';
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
  /** Another one of this wallet took its number, so it never went in and never will. */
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

export interface EmbeddedWalletClient {
  /** It can only sign: every transaction is turned away. Left out: it sends. */
  readonly signsOnly?: true;
  createPasskey(): Promise<ClientResult<EmbeddedWalletPasskey>>;
  signMessage(walletId: string, message: string): Promise<ClientResult<{ signature: string; address: string }>>;
  signTypedData(walletId: string, typedData: unknown): Promise<ClientResult<{ signature: string; address: string }>>;
  exportKey(walletId: string): Promise<ClientResult<{ privateKey: string }>>;
  addRecoveryPasskey(walletId: string): Promise<ClientResult<{ passkeys: number }>>;
  sendTransaction(walletId: string, transaction: WalletTransaction): Promise<ClientResult<{ hash: string }>>;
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

const TEST_PROVIDER_CLIENT_PATH = '/__test-wallet-provider/client';

type Post = (path: string, body: unknown) => Promise<{ status: number; body: unknown } | null>;

export type SendsInDoubt = Map<string, number>;
const SENDS_IN_DOUBT: SendsInDoubt = new Map();

type Act = <T>(walletId: string, action: 'sendtx', payload: unknown, beforeAct?: () => void) => Promise<ClientResult<T>>;

async function sendOnce(
  inDoubt: SendsInDoubt,
  walletId: string,
  transaction: WalletTransaction,
  act: Act,
): Promise<ClientResult<{ hash: string }>> {
  const key = `${walletId}:${transaction.chainId}`;
  const held = inDoubt.get(key);
  const inDoubtNow = { ok: false, failure: 'in_doubt', nothingSent: true } as const;
  if (held !== undefined && held !== transaction.nonce) {
    inDoubt.delete(key);
    return inDoubtNow;
  }
  const attempt = { asked: false };
  const result = await act<{ hash: string }>(walletId, 'sendtx', { transaction }, () => {
    attempt.asked = true;
    inDoubt.set(key, transaction.nonce);
  });
  if (!attempt.asked || (!result.ok && result.failure === 'down')) return result;
  if (result.ok || held === undefined) {
    inDoubt.delete(key);
    return result;
  }
  if (result.failure !== 'chain') return result;
  inDoubt.delete(key);
  return inDoubtNow;
}

const post: Post = async (path, body) => {
  try {
    const res = await fetch(`${TEST_PROVIDER_CLIENT_PATH}/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      return null;
    }
    return { status: res.status, body: json };
  } catch {
    return null;
  }
};

const isSpent = (r: { status: number; body: unknown }) =>
  r.status === 410 && (r.body as { error?: unknown } | null)?.error === 'export_spent';

export function testProviderClient(
  deps: {
    post?: Post;
    assert?: typeof assertWalletPasskey;
    create?: typeof createWalletPasskey;
    inDoubt?: SendsInDoubt;
    /** Stands for the passkey where the provider asks none (`noPasskey`). Null: it didn't give one just now. */
    ticket?: string | null;
  } = {},
): EmbeddedWalletClient {
  const call = deps.post ?? post;
  const inDoubt = deps.inDoubt ?? new Map<string, number>();
  const assert = deps.assert ?? assertWalletPasskey;
  const create = deps.create ?? createWalletPasskey;
  async function act<T>(
    walletId: string,
    action: 'sign' | 'signtyped' | 'sendtx' | 'export' | 'recovery',
    payload: unknown,
    beforeAct?: () => void,
  ): Promise<ClientResult<T>> {
    const { ticket } = deps;
    const answered = (done: Awaited<ReturnType<Post>>): ClientResult<T> => {
      if (!done || done.status >= 500) return { ok: false, failure: 'down' };
      if (done.status === 429) return { ok: false, failure: 'busy' };
      if (isSpent(done)) return { ok: false, failure: 'spent' };
      if (done.status === 422) return { ok: false, failure: 'chain' };
      if (done.status !== 200) return { ok: false, failure: 'refused' };
      return { ok: true, data: done.body as T };
    };
    if (ticket !== undefined && action !== 'export' && action !== 'recovery') {
      if (ticket === null) return { ok: false, failure: 'down', nothingSent: true };
      beforeAct?.();
      return answered(await call(action, { walletId, payload, ticket }));
    }
    const issued = await call('challenge', { walletId, action, payload });
    if (!issued || issued.status >= 500) return { ok: false, failure: 'down', nothingSent: true };
    if (issued.status === 429) return { ok: false, failure: 'busy' };
    if (isSpent(issued)) return { ok: false, failure: 'spent' };
    const ch = issued.body as { challenge?: unknown; allowCredentials?: unknown };
    if (issued.status !== 200 || typeof ch.challenge !== 'string' || !Array.isArray(ch.allowCredentials))
      return { ok: false, failure: 'refused' };
    const assertion = await assert(ch.challenge, ch.allowCredentials as string[]);
    if (!assertion.ok) return assertion;
    beforeAct?.();
    return answered(await call(action, { walletId, payload, challenge: ch.challenge, assertion: assertion.data }));
  }
  return {
    createPasskey: create,
    signMessage: (walletId, message) => act(walletId, 'sign', { message }),
    signTypedData: (walletId, typedData) => act(walletId, 'signtyped', { typedData }),
    exportKey: (walletId) => act(walletId, 'export', undefined),
    async addRecoveryPasskey(walletId) {
      const passkey = await create();
      if (!passkey.ok) return passkey;
      return act(walletId, 'recovery', { passkey: passkey.data });
    },
    sendTransaction: (walletId, transaction) => sendOnce(inDoubt, walletId, transaction, act),
    async read(method, params, chainId) {
      const answer = await call('rpc', { method, params, chainId });
      if (!answer || answer.status !== 200) return undefined;
      const body = answer.body as { result?: unknown } | null;
      return body && 'result' in body ? (body.result ?? null) : undefined;
    },
  };
}

export interface OwnerProviderWallet {
  address: string;
  providerWalletId: string;
  signerTicket?: string | undefined;
}

export function ownerProviderClient(
  deps: OwnerSignerDeps & { create?: typeof createWalletPasskey; loadViem?: () => Promise<Viem> } = {},
): EmbeddedWalletClient {
  const unsupported = async () => ({ ok: false as const, failure: 'unsupported' as const });
  const loadViem = deps.loadViem ? once(deps.loadViem) : defaultLoadViem;
  // What signs is a part of its own that comes after the page stands, and is there before anybody can press.
  if (deps.wallet) void Promise.all([loadViem(), loadSigner()]).catch(() => {});
  const signer = async () => (await loadSigner()).ownerSigner({ assert: assertWalletPasskey, ...deps, loadViem });
  const UNLOADED = { ok: false, failure: 'down', nothingSent: true } as const;

  // Each remembers whose visit it began in before it waits for anything.
  return {
    // Without somebody to read the network and hand it in, every transaction is turned away.
    ...(deps.door && deps.read ? {} : { signsOnly: true as const }),
    createPasskey: deps.create ?? createWalletPasskey,
    signMessage: async (walletId, message, visit = visitNow()) =>
      (await signer().catch(() => null))?.signMessage(walletId, message, visit) ?? UNLOADED,
    signTypedData: async (walletId, typedData, visit = visitNow()) =>
      (await signer().catch(() => null))?.signTypedData(walletId, typedData, visit) ?? UNLOADED,
    exportKey: unsupported,
    addRecoveryPasskey: unsupported,
    // Without it nobody can say whether something of theirs went out before this page was loaded.
    sendTransaction: async (walletId, transaction, visit = visitNow()) =>
      (await signer().catch(() => null))?.sendTransaction(walletId, transaction, visit) ?? { ok: false, failure: 'down' },
    read: deps.read ?? (async () => undefined),
  };
}

export function embeddedWalletClient(
  provider: ProtocolEmbeddedWalletProvider | null,
  wallet: OwnerProviderWallet | null = null,
  read?: NodeRead,
  door?: WalletDoor,
): EmbeddedWalletClient | null {
  if (provider?.id === 'test' && provider.test)
    return testProviderClient({ inDoubt: SENDS_IN_DOUBT, ...(provider.noPasskey ? { ticket: wallet?.signerTicket ?? null } : {}) });
  if (provider?.id === 'turnkey' && !provider.test)
    return ownerProviderClient({ wallet, ...(read ? { read } : {}), ...(door ? { door } : {}) });
  return null;
}
