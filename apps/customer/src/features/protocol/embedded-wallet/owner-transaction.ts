/**
 * A transaction of the wallet that opens with a passkey. It is made here, from what the person confirmed. The provider signs exactly that and sends nothing,
 * so until our own service gets it, it is certain that nothing left. From then on its hash is known and noted, and whatever goes wrong is looked up:
 * the same one may go in again, another one under a new number may not.
 */
import { madeWalletSendsOn } from '@intafaced/contracts/protocol-embedded-wallet';
import type { ClientFailure, ClientResult, NodeRead, WalletTransaction } from './provider-client';

type Viem = typeof import('./provider-client-viem');
type Hex = `0x${string}`;

/** What of our service a wallet needs to send. Without it a wallet can sign, and sends nothing. */
export interface WalletDoor {
  /** Counts one paid signature for exactly this transaction. Null: it may be signed. */
  maySign(chainId: number, unsigned: string): Promise<ClientFailure | null>;
  /** `no`: it surely isn't on its way. `unknown`: it may be. */
  handIn(chainId: number, signed: string): Promise<{ is: 'sent' } | { is: 'no'; failure: ClientFailure } | { is: 'unknown' }>;
}

/** One that went to our service and has no answer yet. `call` tells whether another press means the same. */
export interface SentNote {
  readonly nonce: number;
  readonly hash: Hex;
  readonly call: string;
}
export type NoteBox = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface OwnerSendDeps {
  readonly read: NodeRead;
  readonly door: WalletDoor;
  readonly viem: () => Promise<Viem>;
  /** Asks the passkey and then the provider. What comes back is the signed transaction as the provider wrote it, unchecked. */
  readonly sign: (unsigned: string) => Promise<ClientResult<unknown>>;
  readonly box?: NoteBox | null;
  readonly wait?: (ms: number) => Promise<void>;
}

/** More than any transaction of this app takes. A node that asks for more is wrong, and nobody has to pay for that. */
const MOST_FEE = 10n ** 17n;
const AGAIN_MS = [500, 1_500, 4_000];
const quantity = (value: unknown): bigint | null =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value) : null;
const isHex = (value: string): value is Hex => /^0x(?:[0-9a-fA-F]{2})*$/.test(value);
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const keyOf = (walletId: string, chainId: number) => `if.embedded-wallet.sent.${walletId}:${chainId}`;
const browserBox = (): NoteBox | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
/** What this page signed and knows no answer for, so that the very same one can go in again without another signature. It never leaves the memory. */
const signedHere = new Map<string, { readonly hash: string; readonly signed: Hex }>();
/** Where the browser keeps nothing, the page still remembers. */
const notesHere = new Map<string, SentNote>();

function noted(box: NoteBox | null, key: string): SentNote | null {
  try {
    const kept: unknown = JSON.parse(box?.getItem(key) ?? 'null');
    const { nonce, hash, call } = (kept ?? {}) as Partial<SentNote>;
    if (Number.isSafeInteger(nonce) && typeof hash === 'string' && /^0x[0-9a-f]{64}$/.test(hash) && typeof call === 'string')
      return { nonce: nonce!, hash, call };
  } catch {
    // unreadable: what this page remembers stands
  }
  return notesHere.get(key) ?? null;
}
function note(box: NoteBox | null, key: string, next: SentNote | null): void {
  if (next) notesHere.set(key, next);
  else {
    notesHere.delete(key);
    signedHere.delete(key);
  }
  try {
    if (next) box?.setItem(key, JSON.stringify(next));
    else box?.removeItem(key);
  } catch {
    // the page remembers it
  }
}

/** One at a time for a wallet on a network, in all tabs. A second one isn't left waiting: its passkey would be asked for long after its page gave up. */
const running = new Set<string>();
async function alone<T>(key: string, work: () => Promise<T>, taken: T): Promise<T> {
  if (running.has(key)) return taken;
  running.add(key);
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await work();
    return await navigator.locks.request(key, { ifAvailable: true }, async (lock) => (lock ? await work() : taken));
  } finally {
    running.delete(key);
  }
}

/** Everything the passkey stands for, field by field. */
export interface Fields {
  readonly type: 'eip1559';
  readonly chainId: number;
  readonly to: Hex;
  readonly value: bigint;
  readonly data: Hex;
  readonly nonce: number;
  readonly gas: bigint;
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}

/** The signed transaction, when it is `asked` in every field and `wallet` signed it. Null: it is anything else, and must not go out. */
export async function exactly(viem: Viem, asked: Fields, wallet: string, answer: unknown): Promise<Hex | null> {
  if (typeof answer !== 'string') return null;
  const signed = `0x${answer.replace(/^0x/i, '').toLowerCase()}`;
  if (!isHex(signed) || !signed.startsWith('0x02')) return null;
  try {
    const raw = signed as `0x02${string}`;
    const got = viem.parseTransaction(raw);
    const same =
      got.type === 'eip1559' &&
      got.chainId === asked.chainId &&
      got.to?.toLowerCase() === asked.to.toLowerCase() &&
      (got.value ?? 0n) === asked.value &&
      (got.data ?? '0x').toLowerCase() === asked.data.toLowerCase() &&
      (got.nonce ?? 0) === asked.nonce &&
      got.gas === asked.gas &&
      got.maxFeePerGas === asked.maxFeePerGas &&
      (got.maxPriorityFeePerGas ?? 0n) === asked.maxPriorityFeePerGas &&
      !got.accessList?.length;
    if (!same || !got.r || !got.s || got.yParity === undefined) return null;
    // Written anew from what was asked and that signature, it has to be the same to the last letter: nothing can hide in how it was written.
    if (viem.serializeTransaction(asked, { r: got.r, s: got.s, yParity: got.yParity }) !== signed) return null;
    const signer = await viem.recoverTransactionAddress({ serializedTransaction: raw });
    return signer.toLowerCase() === wallet.toLowerCase() ? signed : null;
  } catch {
    return null;
  }
}

const no = (failure: ClientFailure): { ok: false; failure: ClientFailure; nothingSent: true } => ({
  ok: false,
  failure,
  nothingSent: true,
});

export async function sendAsOwner(
  deps: OwnerSendDeps,
  { address, walletId }: { address: string; walletId: string },
  asked: WalletTransaction,
): Promise<ClientResult<{ hash: string }>> {
  // By the list the whole beta goes by, before anything is read and long before a passkey. Our service holds the same.
  if (!madeWalletSendsOn(asked.chainId)) return no('real_network');
  const key = keyOf(walletId, asked.chainId);
  return alone(key, () => sendAlone(deps, { address, key }, { ...asked }), no('in_doubt'));
}

async function sendAlone(
  deps: OwnerSendDeps,
  { address, key }: { address: string; key: string },
  { chainId, to, value, data, nonce }: WalletTransaction,
): Promise<ClientResult<{ hash: string }>> {
  const { read, door, box = browserBox(), wait = later } = deps;
  let viem: Viem;
  try {
    viem = await deps.viem();
  } catch {
    return no('down');
  }
  const worth = quantity(value);
  if (!viem.isAddress(to, { strict: false }) || !isHex(data) || worth === null || !Number.isSafeInteger(nonce) || nonce < 0)
    return no('refused');
  const ask = (method: Parameters<NodeRead>[0], params: unknown[]) => read(method, params, chainId).catch(() => null);
  const arrived = async (hash: string) => (await ask('eth_getTransactionReceipt', [hash])) !== null;
  const call = viem.keccak256(viem.stringToHex(`${chainId}:${to}:${worth}:${data}`.toLowerCase()));

  /** Hands it in, the very same one again while nobody answers, and says what became of it. */
  const handIn = async (hash: Hex, signed: Hex, tried = false): Promise<ClientResult<{ hash: string }>> => {
    for (let n = 0; ; n += 1) {
      const said = await door.handIn(chainId, signed).catch(() => ({ is: 'unknown' }) as const);
      if (said.is === 'sent' || (said.is === 'unknown' && (await arrived(hash)))) {
        note(box, key, null);
        return { ok: true, data: { hash } };
      }
      // A refusal is certain only for the first try: an earlier one of the same may be on its way.
      if (said.is === 'no' && n === 0 && !tried) return no(said.failure);
      const ms = AGAIN_MS[n];
      if (ms === undefined) return { ok: false, failure: 'down' };
      await wait(ms);
    }
  };

  const [latest, pending] = (
    await Promise.all([ask('eth_getTransactionCount', [address, 'latest']), ask('eth_getTransactionCount', [address, 'pending'])])
  ).map(quantity);
  const before = noted(box, key);
  if (latest === null || latest === undefined || pending === null || pending === undefined) return no(before ? 'in_doubt' : 'down');

  if (before) {
    const same = before.call === call;
    if (await arrived(before.hash)) {
      note(box, key, null);
      if (same) return before.nonce === nonce ? { ok: true, data: { hash: before.hash } } : no('in_doubt');
    } else if (latest > before.nonce) {
      // Its number is used up, and nobody shows us by what. That is told once, and the next press is the person's.
      note(box, key, null);
      return no('in_doubt');
    } else if (nonce !== before.nonce) return no('in_doubt');
    else if (pending > before.nonce) return same ? { ok: true, data: { hash: before.hash } } : no('in_doubt');
    else {
      const kept = same ? signedHere.get(key) : undefined;
      if (kept?.hash === before.hash) return handIn(before.hash, kept.signed, true);
    }
  }
  if (BigInt(nonce) < latest || BigInt(nonce) > pending) return no('chain');
  // Something of this wallet that isn't ours to repeat already waits under that number.
  if (BigInt(nonce) < pending) return no('in_doubt');

  const [needs, price, tip, has] = (
    await Promise.all([
      ask('eth_estimateGas', [{ from: address, to, data, value: `0x${worth.toString(16)}` }]),
      ask('eth_gasPrice', []),
      ask('eth_maxPriorityFeePerGas', []),
      ask('eth_getBalance', [address, 'latest']),
    ])
  ).map(quantity) as (bigint | null)[];
  if (price === null || price === undefined || has === null || has === undefined) return no(before ? 'in_doubt' : 'down');
  if (has < worth) return no('fee');
  if (needs === null || needs === undefined) return no(has === 0n ? 'fee' : 'chain');
  // The gas is read a block before it is used, so there is a fifth more. The price may double until then, as far as the wallet can pay that.
  const gas = (needs * 6n) / 5n;
  const can = (has - worth) / gas;
  if (can < price || can === 0n) return no('fee');
  const maxFeePerGas = can < price * 2n ? can : price * 2n;
  if (gas * price > MOST_FEE) return no('chain');
  const fields: Fields = Object.freeze({
    type: 'eip1559',
    chainId,
    to: viem.getAddress(to),
    value: worth,
    data,
    nonce,
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas: (tip ?? 0n) < maxFeePerGas ? (tip ?? 0n) : maxFeePerGas,
  });
  const unsigned = viem.serializeTransaction(fields);
  const mayNot = await door.maySign(chainId, viem.keccak256(unsigned)).catch((): ClientFailure => 'down');
  if (mayNot) return no(mayNot);

  const answer = await deps.sign(unsigned);
  // The provider sends nothing, so without an answer from it nothing left.
  if (!answer.ok) return no(answer.failure);
  const signed = await exactly(viem, fields, address, answer.data);
  if (!signed) return no('not_as_shown');
  const hash = viem.keccak256(signed);
  note(box, key, { nonce, hash, call });
  signedHere.set(key, { hash, signed });
  const sent = await handIn(hash, signed);
  if (sent.ok || !sent.nothingSent) return sent;
  // This one surely didn't go in. One before it, under the same number, may still.
  note(box, key, before);
  return before ? no('in_doubt') : sent;
}
