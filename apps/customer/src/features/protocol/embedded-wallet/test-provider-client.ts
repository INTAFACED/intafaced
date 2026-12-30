/** The page's side of what stands for the wallets' provider where only test money is. It signs and hands in, so it is also asked what it handed in. */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { onWalletLeaving, visitNow } from './leaving';
import { LOST, pressOf, type Told } from './nothing-sent';
import { assertWalletPasskey, createWalletPasskey } from './provider-client';
import type { ClientResult, EmbeddedWalletClient, SendResult, WalletTransaction } from './provider-client';

const TEST_PROVIDER_CLIENT_PATH = '/__test-wallet-provider/client';

type Post = (path: string, body: unknown) => Promise<{ status: number; body: unknown } | null>;

export type SendsInDoubt = Map<string, number>;
/**
 * One for the page: what no answer came for is still known when the client is made anew. For a wallet on a network it holds the last number without an
 * answer, and beside it each single one that was given away: its request may still be travelling. A sign-out takes it away.
 */
export const SENDS_IN_DOUBT: SendsInDoubt = new Map();
onWalletLeaving(() => SENDS_IN_DOUBT.clear());

/** Whoever asked for it isn't signed in any more. Nothing more is done for them. */
const LEFT = { ok: false, failure: 'refused', nothingSent: true } as const;

/** Null: a number in it is none. */
function wordsOf({ chainId, to, value, data }: Omit<WalletTransaction, 'nonce'>): string | null {
  try {
    return callWords({ chainId, to, value: BigInt(value), data });
  } catch {
    return null;
  }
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

type Signed = { signature: string; address: string };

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
) {
  const call = deps.post ?? post;
  const inDoubt = deps.inDoubt ?? new Map<string, number>();
  const assert = deps.assert ?? assertWalletPasskey;
  const create = deps.create ?? createWalletPasskey;
  async function act<T>(
    walletId: string,
    action: 'sign' | 'signtyped' | 'sendtx' | 'export' | 'recovery',
    payload: unknown,
    visit: number,
    send?: { readonly closed: () => number; readonly gives: () => void },
  ): Promise<ClientResult<T>> {
    const { ticket } = deps;
    const left = (): boolean => visitNow() !== visit;
    if (left()) return LEFT;
    const answered = (done: Awaited<ReturnType<Post>>): ClientResult<T> => {
      // What was signed for somebody who left is given to nobody. One that was sent has more to say.
      if (left() && action !== 'sendtx') return LEFT;
      if (!done || done.status >= 500) return { ok: false, failure: 'down' };
      if (done.status === 429) return { ok: false, failure: 'busy' };
      if (isSpent(done)) return { ok: false, failure: 'spent' };
      if (done.status === 409) return { ok: false, failure: 'replaced' };
      if (done.status === 423) return { ok: false, failure: 'in_doubt' };
      if (done.status === 422) return { ok: false, failure: 'chain' };
      if (done.status !== 200) return { ok: false, failure: 'refused' };
      return { ok: true, data: done.body as T };
    };
    if (ticket !== undefined && action !== 'export' && action !== 'recovery') {
      if (ticket === null) return { ok: false, failure: 'down', nothingSent: true };
      send?.gives();
      return answered(await call(action, { walletId, payload, ticket, ...(send ? { closed: send.closed() } : {}) }));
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
    send?.gives();
    const proof = { challenge: ch.challenge, assertion: assertion.data };
    return answered(await call(action, { walletId, payload, ...proof, ...(send ? { closed: send.closed() } : {}) }));
  }
  /** What it gave to a network for this wallet. `closes`: when that isn't in there, no earlier press for it goes any more. Null: no answer that can be read. */
  async function handedIn(
    walletId: string,
    chainId: number,
    closes?: Omit<WalletTransaction, 'chainId'>,
  ): Promise<Told<{ hash: string; nonce: number; call: string }> | null> {
    const { nonce, to, value, data } = closes ?? {};
    // One that can't be read is any of that number.
    const transaction = closes && wordsOf({ chainId, ...closes }) !== null ? { to, value, data } : null;
    const asks = { walletId, chainId, ...(deps.ticket ? { ticket: deps.ticket } : {}) };
    const said = await (closes ? call('close', { ...asks, nonce, transaction }) : call('handedin', asks));
    const body = said?.status === 200 ? (said.body as { walletId?: unknown; closed?: unknown; handed?: unknown } | null) : null;
    if (typeof body?.walletId !== 'string' || typeof body.closed !== 'number' || !Array.isArray(body.handed)) return null;
    const handed = (body.handed as (Omit<WalletTransaction, 'chainId'> & { hash: string | null })[]).map(({ hash, nonce, ...one }) => ({
      hash: hash ?? '',
      nonce,
      call: wordsOf({ chainId, ...one }) ?? '',
    }));
    return { wallet: body.walletId, closed: body.closed, handed };
  }

  /** One without an answer is said once before another number goes out. */
  async function sendTransaction(walletId: string, transaction: WalletTransaction, visit = visitNow()): Promise<SendResult> {
    const { chainId, nonce } = transaction;
    const key = `${walletId}:${chainId}`;
    const held = inDoubt.get(key);
    const itself = `${key}:${nonce}:${wordsOf(transaction) ?? ''}`;
    /** An earlier request for this very one had no answer. */
    const isGivenBefore = inDoubt.has(itself);
    const ofThis = [{ hash: '', nonce, call: wordsOf(transaction) ?? '' }];
    /** What its provider said last. It keeps one for each number, so when that is another one, what this page held under it is that one. */
    let list: Told<(typeof ofThis)[number]> | null = null;
    const isOther = (): boolean => list?.handed.some((one) => one.nonce === nonce && one.call !== ofThis[0]!.call) ?? false;
    const press = pressOf({
      address: walletId,
      nonce,
      visit,
      call: () => wordsOf(transaction),
      handedIn: async () => (list = await handedIn(walletId, chainId)),
      close: async () => (list = await handedIn(walletId, chainId, transaction)),
      known: () => (isGivenBefore && !isOther() ? ofThis : []),
    });
    // Without it nobody can say what is out, and nothing is begun.
    if ((await press.hear()) === null) return LOST;
    if (held !== undefined && held !== nonce) {
      const said = await press.nothing('in_doubt');
      // Also when this one itself is in the list: the next press gets its answer.
      if (list) inDoubt.delete(key);
      return said;
    }
    const result = await act<{ hash: string }>(walletId, 'sendtx', { transaction }, visit, {
      closed: press.closed,
      gives: () => {
        inDoubt.set(key, nonce);
        inDoubt.set(itself, nonce);
      },
    });
    if (press.left()) return result.ok || !result.nothingSent ? LOST : press.nothing(result.failure);
    // It may have signed it and handed it in.
    if (!result.ok && result.failure === 'down' && !result.nothingSent) return LOST;
    // Its provider knows what became of this number, so nothing about it is in doubt any more.
    const isKnown = !result.ok && (result.failure === 'replaced' || result.failure === 'in_doubt');
    if (result.ok || isKnown || held === undefined) inDoubt.delete(key);
    if (result.ok || result.failure === 'replaced' || !isGivenBefore) inDoubt.delete(itself);
    // Another one took its number for good, so what this page held can't come any more.
    if (!result.ok && result.failure === 'replaced') return press.nothing('replaced', { gone: ofThis });
    // It turned it away before it signed anything.
    return result.ok ? result : press.nothing(result.failure);
  }

  return {
    createPasskey: create,
    signMessage: (walletId: string, message: string, visit = visitNow()) => act<Signed>(walletId, 'sign', { message }, visit),
    signTypedData: (walletId: string, typedData: unknown, visit = visitNow()) => act<Signed>(walletId, 'signtyped', { typedData }, visit),
    exportKey: (walletId: string, visit = visitNow()) => act<{ privateKey: string }>(walletId, 'export', undefined, visit),
    async addRecoveryPasskey(walletId: string, visit = visitNow()): Promise<ClientResult<{ passkeys: number }>> {
      const passkey = await create();
      if (!passkey.ok) return passkey;
      return act(walletId, 'recovery', { passkey: passkey.data }, visit);
    },
    sendTransaction,
    async read(method: string, params: unknown[], chainId: number) {
      const answer = await call('rpc', { method, params, chainId });
      if (!answer || answer.status !== 200) return undefined;
      const body = answer.body as { result?: unknown } | null;
      return body && 'result' in body ? (body.result ?? null) : undefined;
    },
  } satisfies EmbeddedWalletClient;
}
