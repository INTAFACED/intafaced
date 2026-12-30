import type {
  EmbeddedWalletNodeReadMethod,
  EmbeddedWalletPasskey,
  ProtocolEmbeddedWalletMaySignInput,
  ProtocolEmbeddedWalletProvider,
} from '@intafaced/contracts/protocol-embedded-wallet';
import type { TypedDataDefinition } from 'viem';
import { base64url } from '../../session/plain';
import type { WalletDoor } from './owner-transaction';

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

export const OWNER_PROVIDER_API = 'https://api.turnkey.com';
const SIGN_RAW_PAYLOAD = 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2';
/** The provider reads the whole transaction and not a bare hash, so what the passkey stands for can be read there too. */
const SIGN_TRANSACTION = 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2';
const PROVIDER_TIMEOUT_MS = 15_000;
/** So long until the same request is asked again. To the provider that is the same signature, neither a new one nor paid twice. */
const PROVIDER_AGAIN_MS = [500, 1_500, 3_000];

export interface OwnerProviderWallet {
  address: string;
  providerWalletId: string;
  signerTicket?: string | undefined;
}

type Fetcher = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<Response>;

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
    door?: WalletDoor;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
  } = {},
): EmbeddedWalletClient {
  const unsupported = async () => ({ ok: false as const, failure: 'unsupported' as const });
  const assert = deps.assert ?? assertWalletPasskey;
  const send: Fetcher = deps.fetch ?? ((url, init) => fetch(url, { ...init, credentials: 'omit' }));
  const loadViem = deps.loadViem ? viemLoader(deps.loadViem) : defaultLoadViem;
  if (deps.wallet) void loadViem().catch(() => {});

  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  /**
   * Asks the passkey for exactly this request, and then the provider. `again`: while it has no answer the same request is asked again. `mayNot`: whether it is
   * counted, which is asked while the person looks at their passkey, so that nobody waits for it. Without that the provider gets nothing.
   */
  async function submit(
    path: string,
    request: { type: string; organizationId: string; parameters: Record<string, string> },
    { again = [], mayNot }: { again?: readonly number[]; mayNot?: Promise<ClientFailure | null> } = {},
  ): Promise<ClientResult<Record<string, unknown>>> {
    const { type, organizationId, parameters } = request;
    const body = JSON.stringify({ type, timestampMs: String(Date.now()), organizationId, parameters });
    const assertion = await assert(await stampChallenge(body), []);
    if (!assertion.ok) return assertion;
    const uncounted = await mayNot;
    if (uncounted) return { ok: false, failure: uncounted, nothingSent: true };
    const stamp = JSON.stringify({
      authenticatorData: assertion.data.authenticatorData,
      clientDataJson: assertion.data.clientDataJSON,
      credentialId: assertion.data.credentialId,
      signature: assertion.data.signature,
    });
    for (let n = 0; ; n += 1) {
      const said = await answerOf(path, body, stamp);
      const ms = again[n];
      if (said.ok || said.failure !== 'down' || ms === undefined) return said;
      await wait(ms);
    }
  }

  async function answerOf(path: string, body: string, stamp: string): Promise<ClientResult<Record<string, unknown>>> {
    let res: Response;
    let answer: unknown;
    try {
      res = await send(`${OWNER_PROVIDER_API}/public/v1/submit/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Stamp-WebAuthn': stamp },
        body,
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
      if (res.status >= 500) return { ok: false, failure: 'down' };
      if (res.status !== 200 && res.status !== 429) return { ok: false, failure: 'refused' };
      const text = await res.text();
      // External: its "rate limited" and "over its allotted quota" are both a 429, and only the second lasts until the next month.
      if (res.status === 429) return { ok: false, failure: /allotted quota/i.test(text) ? 'spent' : 'busy' };
      answer = JSON.parse(text);
    } catch {
      return { ok: false, failure: 'down' };
    }
    const activity = (answer as { activity?: { status?: unknown; result?: unknown } } | null)?.activity;
    if (activity?.status === 'ACTIVITY_STATUS_PENDING' || activity?.status === 'ACTIVITY_STATUS_CREATED')
      return { ok: false, failure: 'down' };
    if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED') return { ok: false, failure: 'refused' };
    return {
      ok: true,
      data: typeof activity.result === 'object' && activity.result !== null ? (activity.result as Record<string, unknown>) : {},
    };
  }

  async function sendTransaction(walletId: string, transaction: WalletTransaction): Promise<ClientResult<{ hash: string }>> {
    const { wallet, door, read } = deps;
    if (!door || !read) return { ok: false, failure: 'unsupported', nothingSent: true };
    const organizationId = walletId.split('/')[0];
    if (!wallet || wallet.providerWalletId !== walletId || !organizationId) return { ok: false, failure: 'refused', nothingSent: true };
    const sending = await import('./owner-transaction').catch(() => null);
    // Before this page was loaded something of theirs may have gone out, and without it nobody can say.
    if (!sending) return { ok: false, failure: 'down' };
    return sending.sendAsOwner(
      {
        read,
        door,
        viem: loadViem,
        wait,
        ...(deps.now ? { now: deps.now } : {}),
        async sign(unsigned) {
          const { getAddress } = await loadViem();
          const signed = await submit(
            'sign_transaction',
            {
              type: SIGN_TRANSACTION,
              organizationId,
              parameters: {
                signWith: getAddress(wallet.address),
                // External: without the 0x, as the provider's own library sends it.
                unsignedTransaction: unsigned.replace(/^0x/, ''),
                type: 'TRANSACTION_TYPE_ETHEREUM',
              },
            },
            { again: PROVIDER_AGAIN_MS },
          );
          if (!signed.ok) return signed;
          const result = signed.data.signTransactionResult as { signedTransaction?: unknown } | undefined;
          return { ok: true, data: result?.signedTransaction };
        },
      },
      { address: wallet.address, walletId },
      transaction,
    );
  }

  async function signHash(
    walletId: string,
    what: (hash: `0x${string}`) => ProtocolEmbeddedWalletMaySignInput,
    makeHash: (viem: Viem) => `0x${string}` | null,
    recover: (viem: Viem, signature: `0x${string}`) => Promise<string>,
  ): Promise<ClientResult<{ signature: string; address: string }>> {
    const { wallet, door } = deps;
    const subOrganizationId = walletId.split('/')[0];
    if (!wallet || wallet.providerWalletId !== walletId || !subOrganizationId) return { ok: false, failure: 'refused' };
    if (!door) return { ok: false, failure: 'unsupported', nothingSent: true };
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
    const answer = await submit(
      'sign_raw_payload',
      {
        type: SIGN_RAW_PAYLOAD,
        organizationId: subOrganizationId,
        parameters: {
          signWith: checksummed,
          payload: hash,
          encoding: 'PAYLOAD_ENCODING_HEXADECIMAL',
          hashFunction: 'HASH_FUNCTION_NO_OP',
        },
      },
      { mayNot: door.maySign(what(hash)).catch((): ClientFailure => 'down') },
    );
    if (!answer.ok) return answer;
    const signature = joinSignature(answer.data.signRawPayloadResult);
    if (!signature) return { ok: false, failure: 'down' };
    let signer: string;
    try {
      signer = await recover(viem, signature);
    } catch {
      return { ok: false, failure: 'refused' };
    }
    if (signer.toLowerCase() !== wallet.address.toLowerCase()) return { ok: false, failure: 'refused' };
    // Nobody waits for it. Unsaid, its place in the month's count lapses: that is the cheaper mistake.
    void door.signed(hash, signature).catch(() => {});
    return { ok: true, data: { signature, address: checksummed } };
  }

  return {
    // Without somebody to read the network and hand it in, every transaction is turned away.
    ...(deps.door && deps.read ? {} : { signsOnly: true as const }),
    createPasskey: deps.create ?? createWalletPasskey,
    signMessage: (walletId, message) =>
      signHash(
        walletId,
        (hash) => ({ what: 'message', hash }),
        (viem) => viem.hashMessage(message),
        (viem, signature) => viem.recoverMessageAddress({ message, signature }),
      ),
    signTypedData: (walletId, typedData) => {
      const t = typedData as TypedDataDefinition;
      return signHash(
        walletId,
        // Its numbers can be too big for JSON, and as text they are the same number.
        () => ({ what: 'typed data', json: JSON.stringify(t, (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value)) }),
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
    sendTransaction,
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
