import type {
  EmbeddedWalletAct,
  EmbeddedWalletNodeReadMethod,
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletProvider,
} from '@intafaced/contracts/protocol-embedded-wallet';
import type { TypedDataDefinition } from 'viem';
import { base64url } from '../../session/plain';

type Viem = typeof import('./provider-client-viem');

function viemLoader(importer: () => Promise<Viem>): () => Promise<Viem> {
  let pending: Promise<Viem> | undefined;
  return () =>
    (pending ??= importer().catch((err) => {
      pending = undefined;
      throw err;
    }));
}

const defaultLoadViem = viemLoader(() => import('./provider-client-viem'));

export type ClientFailure =
  | 'down'
  | 'passkey'
  | 'refused'
  | 'busy'
  | 'unsupported'
  | 'spent'
  | 'chain'
  | 'in_doubt'
  /** The very same thing went out before, or may be on its way under another number. */
  | 'twice'
  /** Their account is paused, so this wallet gives nothing away. */
  | 'frozen'
  /** Nobody could say whether it is, so nothing goes either. */
  | 'freeze_unread'
  /** This one thing goes only right after signing in. */
  | 'sign_in_again'
  /** They stopped payments from their wallet. */
  | 'off'
  /** More than their limit for a day lets go now. */
  | 'over_day'
  /** Nobody could say either of the two, so nothing goes. */
  | 'limit_unread';

/** Why the wallet keeps something back, by the words of whoever it asks before it signs. */
const HELD: ReadonlyMap<unknown, ClientFailure> = new Map([
  ['frozen', 'frozen'],
  ['unanswered', 'freeze_unread'],
  ['sign in again', 'sign_in_again'],
  ['off', 'off'],
  ['over day', 'over_day'],
  ['limit unanswered', 'limit_unread'],
]);

export type ChainReadMethod = EmbeddedWalletNodeReadMethod;

/** A ticket for this one act and exactly what `hash` stands for, for whoever is signed in. Null: there is none just now. */
export type TicketFor = (act: EmbeddedWalletAct, hash: string) => Promise<string | null>;

export type NodeRead = (method: ChainReadMethod, params: unknown[], chainId: number) => Promise<unknown>;

export interface WalletTransaction {
  chainId: number;
  to: string;
  data: string;
  value: string;
  nonce: number;
  /** It takes the place of whatever hangs under that number, for more than that one pays. */
  urgent?: true;
}

export type ClientResult<T> =
  { ok: true; data: T } | { ok: false; failure: ClientFailure; nothingSent?: true; /** When the same one went out before. */ at?: number };

export interface EmbeddedWalletClient {
  /** It can only sign so far: every transaction is turned away. Left out: it sends. */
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
  if (transaction.urgent) {
    // It waits for no answer about an earlier one. Whichever of the two has that number goes in, and never both.
    const result = await act<{ hash: string }>(walletId, 'sendtx', { transaction });
    if (result.ok && held === transaction.nonce) inDoubt.delete(key);
    return result;
  }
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
    /** The provider asks no passkey: a ticket stands for it. */
    noPasskey?: boolean;
    /** Asked right before each act. Taking the key out, and letting another passkey in, take one beside the passkey. */
    ticketFor?: TicketFor | undefined;
  } = {},
): EmbeddedWalletClient {
  const call = deps.post ?? post;
  const inDoubt = deps.inDoubt ?? new Map<string, number>();
  const assert = deps.assert ?? assertWalletPasskey;
  const create = deps.create ?? createWalletPasskey;
  async function act<T>(walletId: string, action: EmbeddedWalletAct, payload: unknown, beforeAct?: () => void): Promise<ClientResult<T>> {
    const noTicket = { ok: false, failure: 'down', nothingSent: true } as const;
    const ticketNow = async (): Promise<string | null> => {
      const said = new TextEncoder().encode(JSON.stringify([action, payload ?? null]));
      const hash = base64url(await crypto.subtle.digest('SHA-256', said));
      return (await deps.ticketFor?.(action, hash).catch(() => null)) ?? null;
    };
    const isKey = action === 'export' || action === 'recovery';
    const answered = (done: Awaited<ReturnType<Post>>): ClientResult<T> => {
      if (!done || done.status >= 500) return { ok: false, failure: 'down' };
      if (done.status === 429) return { ok: false, failure: 'busy' };
      if (isSpent(done)) return { ok: false, failure: 'spent' };
      if (done.status === 422) {
        const { error, agoMs } = (done.body ?? {}) as { error?: unknown; agoMs?: unknown };
        if (error !== 'already_waiting') return { ok: false, failure: 'chain' };
        return { ok: false, failure: 'twice', ...(typeof agoMs === 'number' ? { at: Date.now() - agoMs } : {}) };
      }
      // Whatever goes to protected money can also stay here for a reason of its own.
      if (done.status === 409) {
        const { why } = (done.body ?? {}) as { why?: unknown };
        return { ok: false, failure: HELD.get(why) ?? 'refused' };
      }
      if (done.status !== 200) return { ok: false, failure: 'refused' };
      return { ok: true, data: done.body as T };
    };
    if (deps.noPasskey && !isKey) {
      const ticket = await ticketNow();
      if (ticket === null) return noTicket;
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
    const ticket = isKey ? await ticketNow() : undefined;
    if (ticket === null) return noTicket;
    beforeAct?.();
    return answered(await call(action, { walletId, payload, challenge: ch.challenge, assertion: assertion.data, ticket }));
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
      if (!answer || answer.status !== 200) return null;
      const body = answer.body as { result?: unknown } | null;
      return body && 'result' in body ? (body.result ?? null) : null;
    },
  };
}

export const OWNER_PROVIDER_API = 'https://api.turnkey.com';
const SIGN_RAW_PAYLOAD = 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2';

export interface OwnerProviderWallet {
  address: string;
  providerWalletId: string;
}

type Fetcher = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string }) => Promise<Response>;

const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

/** External: The provider checks a passkey stamp against the UTF-8 bytes of the hex SHA-256 of the exact request body (its `webauthn-stamper`). */
export async function stampChallenge(body: string): Promise<string> {
  const digest = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body)));
  return base64url(new TextEncoder().encode(digest).buffer);
}

export function joinSignature(result: unknown): `0x${string}` | null {
  if (!result || typeof result !== 'object') return null;
  const { r, s, v } = result as Record<string, unknown>;
  if (typeof r !== 'string' || typeof s !== 'string' || typeof v !== 'string') return null;
  if (!/^[0-9a-fA-F]{1,64}$/.test(r) || !/^[0-9a-fA-F]{1,64}$/.test(s) || !/^0*[01]$/.test(v)) return null;
  return `0x${r.padStart(64, '0')}${s.padStart(64, '0')}${v.endsWith('1') ? '1c' : '1b'}`.toLowerCase() as `0x${string}`;
}

export function ownerProviderClient(
  deps: {
    wallet?: OwnerProviderWallet | null;
    create?: typeof createWalletPasskey;
    assert?: typeof assertWalletPasskey;
    fetch?: Fetcher;
    read?: NodeRead;
    loadViem?: () => Promise<Viem>;
  } = {},
): EmbeddedWalletClient {
  const unsupported = async () => ({ ok: false as const, failure: 'unsupported' as const });
  const assert = deps.assert ?? assertWalletPasskey;
  const send: Fetcher = deps.fetch ?? ((url, init) => fetch(url, { ...init, credentials: 'omit' }));
  const loadViem = deps.loadViem ? viemLoader(deps.loadViem) : defaultLoadViem;
  if (deps.wallet) void loadViem().catch(() => {});

  async function signHash(
    walletId: string,
    makeHash: (viem: Viem) => `0x${string}` | null,
    recover: (viem: Viem, signature: `0x${string}`) => Promise<string>,
  ): Promise<ClientResult<{ signature: string; address: string }>> {
    const wallet = deps.wallet;
    const subOrganizationId = walletId.split('/')[0];
    if (!wallet || wallet.providerWalletId !== walletId || !subOrganizationId) return { ok: false, failure: 'refused' };
    let viem: Viem;
    try {
      viem = await loadViem();
    } catch {
      return { ok: false, failure: 'down', nothingSent: true };
    }
    if (!viem.isAddress(wallet.address)) return { ok: false, failure: 'refused' };
    const hash = makeHash(viem);
    if (!hash) return { ok: false, failure: 'refused' };
    const checksummed = viem.getAddress(wallet.address);
    const body = JSON.stringify({
      type: SIGN_RAW_PAYLOAD,
      timestampMs: String(Date.now()),
      organizationId: subOrganizationId,
      parameters: {
        signWith: checksummed,
        payload: hash,
        encoding: 'PAYLOAD_ENCODING_HEXADECIMAL',
        hashFunction: 'HASH_FUNCTION_NO_OP',
      },
    });
    const assertion = await assert(await stampChallenge(body), []);
    if (!assertion.ok) return assertion;
    const stamp = JSON.stringify({
      authenticatorData: assertion.data.authenticatorData,
      clientDataJson: assertion.data.clientDataJSON,
      credentialId: assertion.data.credentialId,
      signature: assertion.data.signature,
    });
    let res: Response;
    try {
      res = await send(`${OWNER_PROVIDER_API}/public/v1/submit/sign_raw_payload`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Stamp-WebAuthn': stamp },
        body,
      });
    } catch {
      return { ok: false, failure: 'down' };
    }
    if (res.status >= 500) return { ok: false, failure: 'down' };
    if (res.status === 429) return { ok: false, failure: 'busy' };
    if (res.status !== 200) return { ok: false, failure: 'refused' };
    let answer: unknown;
    try {
      answer = await res.json();
    } catch {
      return { ok: false, failure: 'down' };
    }
    const activity = (answer as { activity?: { status?: unknown; result?: { signRawPayloadResult?: unknown } } } | null)?.activity;
    if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED') return { ok: false, failure: 'refused' };
    const signature = joinSignature(activity.result?.signRawPayloadResult);
    if (!signature) return { ok: false, failure: 'down' };
    let signer: string;
    try {
      signer = await recover(viem, signature);
    } catch {
      return { ok: false, failure: 'refused' };
    }
    if (signer.toLowerCase() !== wallet.address.toLowerCase()) return { ok: false, failure: 'refused' };
    return { ok: true, data: { signature, address: checksummed } };
  }

  return {
    signsOnly: true,
    createPasskey: deps.create ?? createWalletPasskey,
    signMessage: (walletId, message) =>
      signHash(
        walletId,
        (viem) => viem.hashMessage(message),
        (viem, signature) => viem.recoverMessageAddress({ message, signature }),
      ),
    signTypedData: (walletId, typedData) => {
      const t = typedData as TypedDataDefinition;
      return signHash(
        walletId,
        (viem) => {
          try {
            return viem.hashTypedData(t);
          } catch {
            return null;
          }
        },
        (viem, signature) => viem.recoverTypedDataAddress({ ...t, signature }),
      );
    },
    exportKey: unsupported,
    addRecoveryPasskey: unsupported,
    sendTransaction: unsupported,
    read: deps.read ?? (async () => null),
  };
}

export function embeddedWalletClient(
  provider: ProtocolEmbeddedWalletProvider | null,
  wallet: OwnerProviderWallet | null = null,
  read?: NodeRead,
  ticketFor?: TicketFor,
): EmbeddedWalletClient | null {
  if (provider?.id === 'test' && provider.test)
    return testProviderClient({ inDoubt: SENDS_IN_DOUBT, noPasskey: provider.noPasskey === true, ticketFor });
  if (provider?.id === 'turnkey' && !provider.test) return ownerProviderClient({ wallet, ...(read ? { read } : {}) });
  return null;
}
