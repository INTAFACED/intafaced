/**
 * The page's side of what stands for the wallets' provider where only test money is. It signs, like the provider that is paid for, and everything else about
 * a transaction is the same as there: `sendAsOwner` makes it, and our own service hands it in.
 */
import type { EmbeddedWalletAct } from '@intafaced/contracts/protocol-embedded-wallet';
import { passkeySynced } from '@intafaced/contracts/passkey-synced';
import { base64url } from '../../session/plain';
import { visitNow } from './leaving';
import type { WalletDoor } from './owner-transaction';
import type {
  ClientFailure,
  ClientResult,
  EmbeddedWalletClient,
  KnownPasskey,
  NodeRead,
  OwnerProviderWallet,
  SendResult,
  TicketFor,
  WalletTransaction,
} from './provider-client';
import { assertWalletPasskey, createWalletPasskey } from './wallet-passkey';

const TEST_PROVIDER_CLIENT_PATH = '/__test-wallet-provider/client';

type Post = (path: string, body: unknown) => Promise<{ status: number; body: unknown } | null>;

/** Whoever asked for it isn't signed in any more. Nothing more is done for them. */
const LEFT = { ok: false, failure: 'refused', nothingSent: true } as const;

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

/** Why it stays here. Whatever goes to protected money can also stay for a reason of its own. */
const HELD: Readonly<Record<string, ClientFailure>> = {
  frozen: 'frozen',
  unanswered: 'freeze_unread',
  'sign in again': 'sign_in_again',
  'old ticket': 'changed',
  'signed out': 'changed',
  off: 'off',
  'over day': 'over_day',
  'limit unanswered': 'limit_unread',
};
const heldBy = (body: unknown): ClientFailure => HELD[String((body as { why?: unknown } | null)?.why)] ?? 'refused';

type Signed = { signature: string; address: string };

const isSpent = (r: { status: number; body: unknown }) =>
  r.status === 410 && (r.body as { error?: unknown } | null)?.error === 'export_spent';

export function testProviderClient(
  deps: {
    post?: Post;
    assert?: typeof assertWalletPasskey;
    create?: typeof createWalletPasskey;
    /** The provider asks no passkey: a ticket stands for it. */
    noPasskey?: boolean;
    /** Asked right before each act. Taking the key out, and letting another passkey in, take one beside the passkey. */
    ticketFor?: TicketFor;
    wallet?: OwnerProviderWallet | null;
    /** Who answers what lies on the chain, and who hands in. Without them it only signs. */
    read?: NodeRead;
    door?: WalletDoor;
    now?: () => number;
    wait?: (ms: number) => Promise<void>;
    loadViem?: () => Promise<typeof import('./provider-client-viem')>;
  } = {},
) {
  const call = deps.post ?? post;
  const assert = deps.assert ?? assertWalletPasskey;
  const create = deps.create ?? createWalletPasskey;
  async function act<T>(walletId: string, action: EmbeddedWalletAct, payload: unknown, visit: number): Promise<ClientResult<T>> {
    const noTicket = { ok: false, failure: 'down', nothingSent: true } as const;
    const ticketNow = async (): Promise<string | null> => {
      const said = new TextEncoder().encode(JSON.stringify([action, payload ?? null]));
      const hash = base64url(await crypto.subtle.digest('SHA-256', said));
      return (await deps.ticketFor?.(action, hash).catch(() => null)) ?? null;
    };
    const isKey = action === 'export' || action === 'recovery';
    const left = (): boolean => visitNow() !== visit;
    if (left()) return LEFT;
    const answered = (done: Awaited<ReturnType<Post>>): ClientResult<T> => {
      // What was signed for somebody who left is given to nobody.
      if (left()) return LEFT;
      if (!done || done.status >= 500) return { ok: false, failure: 'down' };
      if (done.status === 429) return { ok: false, failure: 'busy' };
      if (isSpent(done)) return { ok: false, failure: 'spent' };
      if (done.status === 409) return { ok: false, failure: heldBy(done.body), nothingSent: true };
      if (done.status !== 200) return { ok: false, failure: 'refused' };
      return { ok: true, data: done.body as T };
    };
    if (deps.noPasskey && !isKey) {
      const ticket = await ticketNow();
      if (left()) return LEFT;
      if (ticket === null) return noTicket;
      return answered(await call(action, { walletId, payload, ticket }));
    }
    const issued = await call('challenge', { walletId, action, payload });
    if (left()) return LEFT;
    if (!issued || issued.status >= 500) return { ok: false, failure: 'down', nothingSent: true };
    if (issued.status === 429) return { ok: false, failure: 'busy' };
    if (isSpent(issued)) return { ok: false, failure: 'spent' };
    const ch = issued.body as { challenge?: unknown; allowCredentials?: unknown };
    if (issued.status !== 200 || typeof ch.challenge !== 'string' || !Array.isArray(ch.allowCredentials))
      return { ok: false, failure: 'refused' };
    const assertion = await assert(ch.challenge, ch.allowCredentials as string[]);
    if (left()) return LEFT;
    if (!assertion.ok) return assertion;
    const ticket = isKey ? await ticketNow() : undefined;
    if (left()) return LEFT;
    if (ticket === null) return noTicket;
    return answered(await call(action, { walletId, payload, challenge: ch.challenge, assertion: assertion.data, ticket }));
  }
  async function sendTransaction(walletId: string, transaction: WalletTransaction, visit = visitNow()): Promise<SendResult> {
    const { wallet, read, door, now, wait } = deps;
    // Whether something of theirs is out from before, only our service can say.
    if (!wallet || wallet.providerWalletId !== walletId || !read || !door) return { ok: false, failure: 'unsupported' };
    const loaded = await import('./owner-transaction').catch(() => null);
    if (!loaded || visitNow() !== visit) return { ok: false, failure: 'down' };
    const sign = async (unsigned: string): Promise<ClientResult<unknown>> => {
      const signed = await act<{ signed?: unknown }>(walletId, 'signtx', { unsigned }, visit);
      return signed.ok ? { ok: true, data: signed.data.signed } : signed;
    };
    const viem = deps.loadViem ?? (() => import('./provider-client-viem'));
    const clock = { ...(now ? { now } : {}), ...(wait ? { wait } : {}) };
    return loaded.sendAsOwner({ read, door, viem, sign, ...clock }, { address: wallet.address, walletId }, transaction);
  }

  return {
    createPasskey: create,
    signMessage: (walletId: string, message: string, visit = visitNow()) => act<Signed>(walletId, 'sign', { message }, visit),
    signTypedData: (walletId: string, typedData: unknown, visit = visitNow()) => act<Signed>(walletId, 'signtyped', { typedData }, visit),
    exportKey: (walletId: string, visit = visitNow()) => act<{ privateKey: string }>(walletId, 'export', undefined, visit),
    async addRecoveryPasskey(walletId: string, visit = visitNow()): Promise<ClientResult<{ passkeys: number; added: KnownPasskey }>> {
      const passkey = await create();
      if (!passkey.ok) return passkey;
      const { credentialId, registration } = passkey.data;
      const done = await act<{ passkeys: number }>(walletId, 'recovery', { passkey: passkey.data }, visit);
      const added = { credentialId, synced: passkeySynced(registration?.attestationObject) };
      return done.ok ? { ok: true, data: { passkeys: done.data.passkeys, added } } : done;
    },
    sendTransaction,
    async read(method, params, chainId) {
      if (deps.read) return deps.read(method, params, chainId);
      const answer = await call('rpc', { method, params, chainId });
      if (!answer || answer.status !== 200) return undefined;
      const body = answer.body as { result?: unknown } | null;
      return body && 'result' in body ? (body.result ?? null) : undefined;
    },
  } satisfies EmbeddedWalletClient;
}
