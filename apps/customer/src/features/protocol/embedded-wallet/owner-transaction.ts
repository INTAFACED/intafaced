/**
 * A transaction of the wallet that opens with a passkey. It is made here, from what the person confirmed. The provider signs exactly that and sends nothing,
 * so until our own service gets it, it is certain that nothing left. From then on `last-sent.ts` says what is known of it, and what comes next follows from
 * that: the same one may go in again, and nothing else takes its number, or the next one, while nobody can say.
 */
import { callWords, madeWalletSendsOn, type ProtocolEmbeddedWalletMaySignInput } from '@intafaced/contracts/protocol-embedded-wallet';
import { standing, waitsUntil, type Handed, type Hex, type Standing } from './last-sent';
import { onWalletLeaving } from './leaving';
import type { ClientFailure, ClientResult, NodeRead, WaitsFor, WalletTransaction } from './provider-client';

type Viem = typeof import('./provider-client-viem');

/** What of our service a wallet needs that is opened with a passkey: every signature of it is paid for. */
export interface WalletDoor {
  /**
   * Keeps a place for exactly this among what may be signed this month. It gets the thing itself, and reads in it whether it only takes something away.
   * Null: it may be signed.
   */
  maySign(what: ProtocolEmbeddedWalletMaySignInput): Promise<ClientFailure | null>;
  /** Something other than a transaction was signed: from now on its place counts. */
  signed(hash: string, signature: string): Promise<void>;
  /** What our service handed in for this person, newest first, and for which wallet. Null: it doesn't answer. */
  handedIn(chainId: number): Promise<{ readonly wallet: string | null; readonly handed: readonly Handed[] } | null>;
  /** `no`: it surely isn't on its way. `unknown`: it may be. */
  handIn(chainId: number, signed: string): Promise<{ is: 'sent' } | { is: 'no'; failure: ClientFailure } | { is: 'unknown' }>;
}

export interface OwnerSendDeps {
  readonly read: NodeRead;
  readonly door: WalletDoor;
  readonly viem: () => Promise<Viem>;
  /** Asks the passkey and then the provider. What comes back is the signed transaction as the provider wrote it, unchecked. */
  readonly sign: (unsigned: string) => Promise<ClientResult<unknown>>;
  readonly wait?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/** More than any transaction of this app takes. A node that asks for more is wrong, and nobody has to pay for that. */
const MOST_FEE = 10n ** 17n;
const AGAIN_MS = [500, 1_500, 4_000];
/** So many a page remembers. What is older was answered long ago. */
const KEPT = 50;
/** So many blocks have to lie on one before it is told as settled that another one took a number. */
const DEEP = 3n;
/** A node takes another one under the same number only for a tenth more. */
const dearer = (fee: bigint): bigint => (fee * 9n) / 8n + 1n;
const largest = (...all: bigint[]): bigint => all.reduce((a, b) => (a > b ? a : b));
const smallest = (...all: bigint[]): bigint => all.reduce((a, b) => (a < b ? a : b));
const quantity = (value: unknown): bigint | null =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value) : null;
const isHex = (value: string): value is Hex => /^0x(?:[0-9a-fA-F]{2})*$/.test(value);
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What this page knows of a wallet on a network beside what our service noted. It never leaves the memory, and goes with a sign-out. */
interface Here {
  handed: Handed[];
  /** What is signed and has no answer yet: the very same one goes in again without another signature. */
  readonly signed: Map<string, Hex>;
  /** Of these the person was told that they are sent, so another one may stand behind them. */
  readonly sure: Set<string>;
  /** What our service said last that it handed in. Null: it said nothing since the sign-in, so this page can't say that something never went out. */
  heard: readonly Handed[] | null;
  /** The person was told that the next press goes out instead of this one. */
  instead: string | null;
}
const pages = new Map<string, Here>();
/** Somebody else may sit here by the time a passkey answers. */
let visit = 0;
onWalletLeaving(() => {
  pages.clear();
  visit += 1;
});
const pageOf = (key: string): Here => {
  const here = pages.get(key) ?? { handed: [], signed: new Map(), sure: new Set(), heard: null, instead: null };
  pages.set(key, here);
  return here;
};
const forgotten = (here: Here, hash: string): void => {
  here.handed = here.handed.filter((one) => one.hash !== hash);
  here.signed.delete(hash);
};
const newestFirst = (handed: readonly Handed[]): Handed[] => [...handed].sort((a, b) => b.at - a.at);
/** Those of the lowest number, which is the one that everything waits for. */
const nextOf = (open: readonly Handed[]): readonly Handed[] => {
  const lowest = Math.min(...open.map(({ nonce }) => nonce));
  return newestFirst(open.filter(({ nonce }) => nonce === lowest));
};
const isSome = (handed: readonly Handed[]): handed is readonly [Handed, ...Handed[]] => handed.length > 0;

/**
 * Reads like `read`, but for the next number of this wallet: whatever waits longer than anybody waits for gives its number back, so that something else can
 * take it. Behind it nothing would ever get through.
 */
export const withNumberBack =
  (read: NodeRead, handedIn: WalletDoor['handedIn'], now: () => number = Date.now): NodeRead =>
  async (method, params, chainId) => {
    const said = await read(method, params, chainId);
    if (method !== 'eth_getTransactionCount' || params[1] !== 'pending') return said;
    const next = quantity(said);
    const used = next === null ? null : quantity(await read(method, [params[0], 'latest'], chainId));
    if (next === null || used === null || next <= used) return said;
    const told = await handedIn(chainId);
    if (!told?.wallet || String(params[0]).toLowerCase() !== told.wallet.toLowerCase()) return said;
    const waiting = nextOf(told.handed.filter(({ nonce }) => BigInt(nonce) >= used && BigInt(nonce) < next));
    return isSome(waiting) && now() >= waitsUntil(waiting) ? `0x${waiting[0].nonce.toString(16)}` : said;
  };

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

const no = (failure: ClientFailure, waits?: WaitsFor): { ok: false; failure: ClientFailure; nothingSent: true; waits?: WaitsFor } => ({
  ok: false,
  failure,
  nothingSent: true,
  ...(waits ? { waits } : {}),
});
/** This very one may be out already, so nobody says that nothing was sent. */
const LOST = { ok: false, failure: 'down' } as const;

export async function sendAsOwner(
  deps: OwnerSendDeps,
  { address, walletId }: { address: string; walletId: string },
  asked: WalletTransaction,
): Promise<ClientResult<{ hash: string }>> {
  // By the list the whole beta goes by, before anything is read and long before a passkey. Our service holds the same.
  if (!madeWalletSendsOn(asked.chainId)) return no('real_network');
  const key = `if.embedded-wallet.send.${walletId}:${asked.chainId}`;
  return alone(key, () => sendAlone(deps, { address, key }, { ...asked }), no('in_doubt'));
}

async function sendAlone(
  deps: OwnerSendDeps,
  { address, key }: { address: string; key: string },
  { chainId, to, value, data, nonce }: WalletTransaction,
): Promise<ClientResult<{ hash: string }>> {
  const { read, door, wait = later, now = Date.now } = deps;
  let viem: Viem;
  try {
    viem = await deps.viem();
  } catch {
    return no('down');
  }
  const worth = quantity(value);
  if (!viem.isAddress(to, { strict: false }) || !isHex(data) || worth === null || !Number.isSafeInteger(nonce) || nonce < 0)
    return no('refused');
  const mine = visit;
  const ask = (method: Parameters<NodeRead>[0], params: unknown[]) => read(method, params, chainId).catch(() => undefined);
  const count = async (at: 'latest' | 'pending') => quantity(await ask('eth_getTransactionCount', [address, at]));
  const look = async (handed: readonly [Handed, ...Handed[]], used?: bigint | null) =>
    standing(ask, handed, used === undefined ? await count('latest') : used);
  /** The newest blocks can still be replaced, and a node can be behind itself. Only below them is a number used up for good. */
  const usedForGood = async (): Promise<boolean> => {
    const head = quantity(await ask('eth_blockNumber', []));
    if (head === null) return false;
    const then = quantity(await ask('eth_getTransactionCount', [address, `0x${(head > DEEP ? head - DEEP : 0n).toString(16)}`]));
    return then !== null && then > BigInt(nonce);
  };
  const call = viem.keccak256(viem.stringToHex(callWords({ chainId, to, value: worth, data })));

  const used = await count('latest');
  const [next, told] = await Promise.all([count('pending'), door.handedIn(chainId).catch(() => null)]);
  if (visit !== mine) return no('refused');
  const here = pageOf(key);
  if (told) here.heard = told.wallet?.toLowerCase() === address.toLowerCase() ? told.handed : [];
  const theirs = here.heard ?? [];
  const all = newestFirst([...theirs, ...here.handed.filter(({ hash }) => !theirs.some((one) => one.hash === hash))]);

  /** This very press went in before. Two of one number can't both be in a block, so whichever of them it is, this is the answer. */
  const before = all.filter((one) => one.nonce === nonce);
  const again = before.some((one) => one.call === call);
  /** Those that nobody heard of again, and whatever has the number that is asked for. */
  const open = all.filter(
    (one) => (used === null || BigInt(one.nonce) >= used) && (one.nonce >= nonce || one.call === call || !here.sure.has(one.hash)),
  );
  const waits = nextOf(open);
  const waitsFor = (instead = false): WaitsFor | undefined =>
    isSome(waits) ? { to: waits[0].to, since: waits[0].at, until: waitsUntil(waits), ...(instead ? { instead } : {}) } : undefined;
  /** Nothing goes out now. Whether something of this press is out from before is another question. */
  const stop = (failure: ClientFailure) => (again ? LOST : no(failure));
  const sent = (hash: string): ClientResult<{ hash: string }> => {
    here.sure.add(hash);
    here.signed.delete(hash);
    return { ok: true, data: { hash } };
  };
  /** What the person hears of it. Null: it isn't settled, and it may be tried again. */
  const became = async (is: Standing): Promise<ClientResult<{ hash: string }> | null> => {
    if (is.is === 'may be on its way') return null;
    if (is.is !== 'can’t come any more' && is.one.call === call) return sent(is.one.hash);
    // Another one has its number.
    if (is.is === 'on its way') return null;
    return (await usedForGood()) ? no('replaced') : LOST;
  };
  // It may have gone in before this page knew of it, or its number is used up and nobody can say whether by this one.
  const may = again || (told === null && (!here.heard || (used !== null && BigInt(nonce) < used)));
  if (used === null || next === null || told === null) return may ? LOST : isSome(waits) ? no('in_doubt', waitsFor()) : no('down');

  /** Hands it in, the very same one again while nobody answers. `fee_rose`: it surely isn't there and can't get there any more. */
  const handIn = async (one: Handed, signed: Hex, tried: boolean): Promise<ClientResult<{ hash: string }> | 'fee_rose'> => {
    for (let n = 0; ; n += 1) {
      const said = await door.handIn(chainId, signed).catch(() => ({ is: 'unknown' }) as const);
      if (said.is === 'sent') return sent(one.hash);
      // A refusal is certain only for the first try: an earlier one of the same may be on its way.
      if (said.is === 'no' && n === 0 && !tried) {
        forgotten(here, one.hash);
        return stop(said.failure);
      }
      const is = await look([one, ...before.filter(({ hash }) => hash !== one.hash)]);
      const known = await became(is);
      if (known) return known;
      if (is.is === 'may be on its way' && said.is === 'no' && said.failure === 'fee_rose') return 'fee_rose';
      const ms = AGAIN_MS[n];
      if (ms === undefined) return LOST;
      await wait(ms);
    }
  };

  if (again && isSome(before)) {
    const known = await became(await look(before, used));
    if (known) return known;
    // Something else took its number since. That one isn't pushed out by a press for this one, as long as it may arrive.
    const other = before.filter((one) => one.call !== call);
    if (isSome(other) && now() < waitsUntil(other)) return LOST;
    const kept = before.find((one) => one.call === call && here.signed.has(one.hash));
    if (kept) {
      const done = await handIn(kept, here.signed.get(kept.hash)!, true);
      if (done !== 'fee_rose') return done;
    }
  } else if (isSome(waits)) {
    // Its receipt can be there a moment before it counts.
    if ((await look(waits, used)).is === 'in a block' || now() < waitsUntil(waits) || waits[0].nonce !== nonce)
      return no('in_doubt', waitsFor());
    // From here on another one may take its number, and only one of the two can go in. That is said first.
    if (here.instead !== waits[0].hash) {
      here.instead = waits[0].hash;
      return no('in_doubt', waitsFor(true));
    }
  } else if (BigInt(nonce) < used) return no('replaced');
  else if (BigInt(nonce) > next) return no('chain');
  // Something of this wallet that didn't go through us already waits under that number.
  else if (BigInt(nonce) < next) return no('in_doubt');
  if (BigInt(nonce) < used) return again ? LOST : no('replaced');

  const [needs, price, tip, has] = (
    await Promise.all([
      ask('eth_estimateGas', [{ from: address, to, data, value: `0x${worth.toString(16)}` }]),
      ask('eth_gasPrice', []),
      ask('eth_maxPriorityFeePerGas', []),
      ask('eth_getBalance', [address, 'latest']),
    ])
  ).map(quantity) as (bigint | null)[];
  if (price === null || price === undefined || has === null || has === undefined) return stop('down');
  if (has < worth) return stop('fee');
  if (needs === null || needs === undefined) return stop(has === 0n ? 'fee' : 'chain');
  // Nothing that a network does takes no gas: such an answer is no answer.
  if (needs === 0n) return stop('chain');
  // The gas is read a block before it is used, so there is a fifth more. The price may double until then, as far as the wallet can pay that.
  const gas = (needs * 6n) / 5n;
  const can = (has - worth) / gas;
  /** Whatever has this number gives it up only for more. */
  const over = (of: (one: Handed) => bigint): bigint => largest(0n, ...before.map((one) => dearer(of(one))));
  const least = largest(
    price,
    over((one) => one.maxFeePerGas),
  );
  if (can < least || can === 0n) return stop('fee');
  const most = MOST_FEE / gas;
  if (least > most) return stop('chain');
  const maxFeePerGas = smallest(largest(price * 2n, least), can, most);
  const fields: Fields = Object.freeze({
    type: 'eip1559',
    chainId,
    to: viem.getAddress(to),
    value: worth,
    data,
    nonce,
    gas,
    maxFeePerGas,
    maxPriorityFeePerGas: smallest(
      largest(
        tip ?? 0n,
        over((one) => one.maxPriorityFeePerGas),
      ),
      maxFeePerGas,
    ),
  });
  const unsigned = viem.serializeTransaction(fields);
  const mayNot = await door.maySign({ what: 'transaction', chainId, unsigned }).catch((): ClientFailure => 'down');
  if (mayNot) return stop(mayNot);

  const answer = await deps.sign(unsigned);
  // The provider sends nothing, so without an answer from it nothing left.
  if (!answer.ok) return stop(answer.failure);
  const signed = await exactly(viem, fields, address, answer.data);
  if (!signed) return stop('not_as_shown');
  if (visit !== mine) return stop('refused');
  const { maxPriorityFeePerGas } = fields;
  const one: Handed = { hash: viem.keccak256(signed), nonce, call, to: fields.to, maxFeePerGas, maxPriorityFeePerGas, at: now() };
  here.handed = [one, ...here.handed].slice(0, KEPT);
  here.signed.set(one.hash, signed);
  here.instead = null;
  const done = await handIn(one, signed, false);
  return done === 'fee_rose' ? LOST : done;
}
