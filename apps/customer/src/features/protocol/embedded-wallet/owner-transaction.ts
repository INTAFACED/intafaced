/**
 * A transaction of the wallet that opens with a passkey. It is made here, from what the person confirmed. The provider signs exactly that and sends nothing.
 * Only our own service hands it in, and it keeps a row for each press: open, handed in or closed. `last-sent.ts` says what is known of those that went in, and
 * what comes next follows from that: the same one may go in again, and nothing else takes its number, or the next one, while nobody can say.
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn } from '@intafaced/contracts/made-wallet-networks';
import type { ProtocolEmbeddedWalletMaySignInput } from '@intafaced/contracts/protocol-embedded-wallet-send';
import { standing, waitsUntil, type Handed, type Hex } from './last-sent';
import { onWalletLeaving, visitNow } from './leaving';
import { LOST, NOT_THERE, nothingSent, type Press } from './nothing-sent';
import type { ClientFailure, ClientResult, NodeRead, SendResult, WaitsFor, WalletTransaction } from './provider-client';

type Viem = typeof import('./provider-client-viem');

/** What of our service a wallet needs that is opened with a passkey: every signature of it is paid for. */
export interface WalletDoor {
  /**
   * Counts one signature for exactly this among what may be signed this month. It gets the thing itself, and reads in it whether it only takes something
   * away. Null: it is counted, and may be signed.
   */
  maySign(what: ProtocolEmbeddedWalletMaySignInput): Promise<ClientFailure | null>;
  /** What our service ever handed in for this wallet from the number `from` on, newest first. Null: no answer, or somebody else is signed in. */
  handedIn(chainId: number, wallet: string, from: number): Promise<readonly Handed[] | null>;
  /** The press begins, and every other open one of its number is closed. Answers like `handedIn`. */
  open(chainId: number, press: Press & { readonly call: string }, from: number): Promise<readonly Handed[] | null>;
  /** `id`: the press it was signed for, which has to be open. `unknown`: it may be on its way. */
  handIn(chainId: number, id: string, signed: string): Promise<{ is: 'sent' } | { is: 'no'; failure: ClientFailure } | { is: 'unknown' }>;
  /** This press and every open one that means the same doesn't go in any more. `isOut`: one of them did before. Null: no answer. */
  close(chainId: number, press: Press): Promise<{ readonly isOut: boolean } | null>;
}

export interface OwnerSendDeps {
  readonly read: NodeRead;
  readonly door: WalletDoor;
  readonly viem: () => Promise<Viem>;
  /**
   * Asks the passkey, then `count`, and then the provider, which gets nothing when that names a reason. What comes back is the signed transaction as the
   * provider wrote it, unchecked.
   */
  readonly sign: (unsigned: string, count: () => Promise<ClientFailure | null>) => Promise<ClientResult<unknown>>;
  readonly wait?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/** More than any transaction of this app takes. A node that asks for more is wrong, and nobody has to pay for that. */
const MOST_FEE = 10n ** 17n;
const AGAIN_MS = [500, 1_500, 4_000];
/** So many blocks have to lie on one before it is told as settled that another one took a number. */
const DEEP = 3n;
/** And so many where nobody can show which one it was. A node still knows what was there then. */
const FAR = 64n;
/** A node takes another one under the same number only for a tenth more. */
const dearer = (fee: bigint): bigint => (fee * 9n) / 8n + 1n;
const largest = (...all: bigint[]): bigint => all.reduce((a, b) => (a > b ? a : b));
const smallest = (...all: bigint[]): bigint => all.reduce((a, b) => (a < b ? a : b));
const quantity = (value: unknown): bigint | null =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{1,64}$/.test(value) ? BigInt(value) : null;
const isHex = (value: string): value is Hex => /^0x(?:[0-9a-fA-F]{2})*$/.test(value);
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What this page keeps of a wallet on a network. None of it says what is out. It never leaves the memory, and goes with a sign-out. */
interface Here {
  /** What is signed and has no answer yet, by what it does: the very same one goes in again without another signature. */
  readonly signed: Map<string, { readonly one: Handed; readonly raw: Hex }>;
  /** Of these the person was told that they are sent, so another one may stand behind them. */
  readonly sure: Set<string>;
  /** The person was told that the next press goes out instead of this one. */
  instead: string | null;
}
const pages = new Map<string, Here>();
onWalletLeaving(() => pages.clear());
const pageOf = (key: string): Here => {
  const here = pages.get(key) ?? { signed: new Map(), sure: new Set(), instead: null };
  pages.set(key, here);
  return here;
};
const newestFirst = (handed: readonly Handed[]): Handed[] => [...handed].sort((a, b) => b.at - a.at);
/** Those of the lowest number, which is the one that everything waits for. */
const nextOf = (open: readonly Handed[]): readonly Handed[] => {
  const lowest = Math.min(...open.map(({ nonce }) => nonce));
  return newestFirst(open.filter(({ nonce }) => nonce === lowest));
};
const isSome = (handed: readonly Handed[]): handed is readonly [Handed, ...Handed[]] => handed.length > 0;

/** Whether the person was told here that it is sent. */
const isSure = ({ hash }: Handed): boolean => [...pages.values()].some(({ sure }) => sure.has(hash));

/**
 * Reads like `read`, but for the next number of this wallet: whatever waits longer than anybody waits for gives its number back, so that something else can
 * take it. Behind it nothing would ever get through. One that this page called sent keeps its number, and what comes next stands behind it.
 */
export const withNumberBack =
  (read: NodeRead, handedIn: WalletDoor['handedIn'], now: () => number = Date.now): NodeRead =>
  async (method, params, chainId) => {
    const visit = visitNow();
    const said = await read(method, params, chainId);
    if (method !== 'eth_getTransactionCount' || params[1] !== 'pending') return said;
    const next = quantity(said);
    if (visitNow() !== visit) return undefined;
    const used = next === null ? null : quantity(await read(method, [params[0], 'latest'], chainId));
    if (visitNow() !== visit) return undefined;
    if (next === null || used === null || next <= used) return said;
    const handed = await handedIn(chainId, String(params[0]), Number(used));
    if (visitNow() !== visit) return undefined;
    if (!handed) return said;
    const held = new Set(handed.filter(isSure).map(({ nonce }) => nonce));
    const waiting = nextOf(handed.filter(({ nonce }) => BigInt(nonce) < next && !held.has(nonce)));
    return isSome(waiting) && now() >= waitsUntil(waiting) ? `0x${waiting[0].nonce.toString(16)}` : said;
  };

/** One at a time for a wallet on a network, in all tabs. A second one isn't left waiting: its passkey would be asked for long after its page gave up. */
const running = new Map<string, string>();
/** `what`: the very thing that is done. `taken` gets what is done instead, or null when that is in another tab. */
async function alone<T>(key: string, what: string, work: () => Promise<T>, taken: (by: string | null) => Promise<T>): Promise<T> {
  const by = running.get(key);
  if (by !== undefined) return taken(by);
  running.set(key, what);
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await work();
    return await navigator.locks.request(key, { ifAvailable: true }, async (lock) => (lock ? await work() : await taken(null)));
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

const callOf = (viem: Viem, asked: Parameters<typeof callWords>[0]): Hex => viem.keccak256(viem.stringToHex(callWords(asked)));

export async function sendAsOwner(
  deps: OwnerSendDeps,
  { address, walletId }: { address: string; walletId: string },
  asked: WalletTransaction,
): Promise<SendResult> {
  const { chainId, nonce, to, data } = asked;
  const { door } = deps;
  // By the list the whole beta goes by, before anything is read and long before a passkey. Our service holds the same.
  if (!madeWalletSendsOn(chainId)) return NOT_THERE;
  const visit = visitNow();
  const pressed = { id: crypto.randomUUID(), wallet: address, nonce, call: null };
  const close: WalletDoor['close'] = (...one) => door.close(...one);
  const value = quantity(asked.value);
  const viem = await deps.viem().catch(() => null);
  if (!viem) return nothingSent(close, { chainId, press: pressed, visit }, 'down');
  if (!viem.isAddress(to, { strict: false }) || !isHex(data) || value === null || !Number.isSafeInteger(nonce) || nonce < 0)
    return nothingSent(close, { chainId, press: pressed, visit }, 'refused');
  const press = { ...pressed, call: callOf(viem, { chainId, to, value, data }) };
  const key = `if.embedded-wallet.send.${walletId}:${chainId}`;
  const what = `${nonce}:${press.call}`;
  return alone(
    key,
    what,
    () => sendAlone({ ...deps, loaded: viem }, { here: pageOf(key), press, visit, what }, { chainId, to, data, value }),
    // What another tab sends in this moment may be this very one, and nothing that is under way is closed for a second click.
    async (by) => (by === null || by === what ? LOST : nothingSent(close, { chainId, press, visit }, 'in_doubt')),
  );
}

async function sendAlone(
  deps: OwnerSendDeps & { readonly loaded: Viem },
  { here, press, visit, what }: { here: Here; press: Press & { call: string }; visit: number; what: string },
  { chainId, to, value, data }: { chainId: number; to: Hex; value: bigint; data: Hex },
): Promise<SendResult> {
  const { read, door, loaded: viem, wait = later, now = Date.now } = deps;
  const { nonce, call, wallet: address } = press;
  /** Whoever pressed isn't signed in any more, or signed in anew. Nothing is asked or told for them after that. */
  const left = (): boolean => visitNow() !== visit;
  const nothing = (failure: ClientFailure, waits?: WaitsFor) =>
    nothingSent((...one) => door.close(...one), { chainId, press, visit }, failure, waits);
  const ask = async (method: Parameters<NodeRead>[0], params: unknown[]) =>
    left() ? undefined : read(method, params, chainId).catch(() => undefined);
  const count = async (at: 'latest' | 'pending') => quantity(await ask('eth_getTransactionCount', [address, at]));

  // The used ones are read before what went in, so whatever went in before that has its receipt by now.
  const used = await count('latest');
  const next = await count('pending');
  if (left()) return LOST;
  if (used === null || next === null) return nothing('down');
  const open = () => door.open(chainId, press, Math.min(nonce, Number(used))).catch(() => null);
  const all = await open();
  if (left()) return LOST;
  // Without our service nobody can say what is out, and nothing is begun.
  if (!all) return nothing('down');

  /** This payment went in before. Two of one number can't both be in a block, so whichever of them it is, this is the answer. */
  let before = all.filter((one) => one.nonce === nonce);
  const waits = nextOf(
    all.filter((one) => BigInt(one.nonce) >= used && (one.nonce >= nonce || one.call === call || !here.sure.has(one.hash))),
  );
  const waitsFor = (these: readonly [Handed, ...Handed[]], instead = false): WaitsFor => ({
    to: these[0].to,
    since: these[0].at,
    until: waitsUntil(these),
    ...(instead ? { instead } : {}),
  });
  /** Two of one number: only one can go in. That is said once, before anything is signed in the place of `one`. */
  const isNews = ({ hash }: Handed): boolean => here.instead !== hash;
  const sent = (hash: string): SendResult => {
    if (left()) return LOST;
    here.sure.add(hash);
    here.signed.delete(what);
    return { ok: true, data: { hash } };
  };
  /**
   * Another one has its number, so deep that nothing takes it back: one of ours that has a receipt there while nothing of this payment does. Of one that
   * didn't come through us nobody has a receipt to show, and a node that lags looks just the same, so that counts only far deeper. All of it is read
   * while one and the same block stands.
   */
  const isTaken = async (): Promise<boolean> => {
    const head = quantity(await ask('eth_blockNumber', []));
    if (head === null) return false;
    const under = (blocks: bigint) => `0x${largest(0n, head - blocks).toString(16)}`;
    const isUsedUnder = async (blocks: bigint) =>
      (quantity(await ask('eth_getTransactionCount', [address, under(blocks)])) ?? 0n) > BigInt(nonce);
    const block = async () => {
      const answer = await ask('eth_getBlockByNumber', [under(DEEP), false]);
      return typeof answer === 'object' && answer !== null && 'hash' in answer && typeof answer.hash === 'string' ? answer.hash : null;
    };
    const first = await block();
    if (first === null || !(await isUsedUnder(DEEP)) || left()) return false;
    const handed = await door.handedIn(chainId, address, nonce).catch(() => null);
    if (!handed) return false;
    const those = await Promise.all(
      handed
        .filter((one) => one.nonce === nonce)
        .map(async (one) => ({ isIts: one.call === call, receipt: await ask('eth_getTransactionReceipt', [one.hash]) })),
    );
    if (those.some(({ isIts, receipt }) => isIts && receipt !== null)) return false;
    const isOurs = those.some(({ isIts, receipt }) => !isIts && typeof receipt === 'object' && receipt !== null);
    return (isOurs || (await isUsedUnder(FAR))) && (await block()) === first && !left();
  };
  /** What became of this payment, which went in at least once. Null: it isn't settled, and it may go in again. */
  const became = async (its: readonly [Handed, ...Handed[]], usedThen?: bigint): Promise<SendResult | null> => {
    const is = await standing(ask, its, usedThen ?? (await count('latest')));
    if (left()) return LOST;
    if (is.is === 'may be on its way') return null;
    if (is.is !== 'can’t come any more') {
      if (is.one.call === call) return sent(is.one.hash);
      // Another one waits with its number.
      if (is.is === 'on its way') return null;
    }
    return (await isTaken()) ? { ok: false, failure: 'replaced', neverComes: true } : LOST;
  };
  /** Hands it in, the very same one again while nobody answers. `fee_rose`: the network takes more for it by now. */
  const handIn = async (one: Handed, raw: Hex): Promise<SendResult | 'fee_rose'> => {
    for (let n = 0; ; n += 1) {
      if (left()) return LOST;
      const said = await door.handIn(chainId, press.id, raw).catch(() => ({ is: 'unknown' }) as const);
      if (said.is === 'sent') return sent(one.hash);
      if (said.is === 'no') {
        here.signed.delete(what);
        return said.failure === 'fee_rose' ? 'fee_rose' : nothing(said.failure);
      }
      const known = await became([one, ...before.filter(({ hash }) => hash !== one.hash)]);
      if (known) return known;
      const ms = AGAIN_MS[n];
      if (ms === undefined || left()) return LOST;
      await wait(ms);
    }
  };

  const again = before.some((one) => one.call === call);
  if (again && isSome(before)) {
    const known = await became(before, used);
    if (known) return known;
    // Something else took its number since. That one isn't pushed out by a press for this one as long as it may arrive, and after that not without a word.
    const other = before.filter((one) => one.call !== call);
    if (isSome(other)) {
      if (now() < waitsUntil(other)) return LOST;
      if (isNews(other[0])) {
        here.instead = other[0].hash;
        return { ...LOST, waits: waitsFor(other, true) };
      }
    }
  } else if (isSome(waits)) {
    // Its receipt can be there a moment before it counts.
    const is = await standing(ask, waits, used);
    if (left()) return LOST;
    if (is.is === 'in a block' || now() < waitsUntil(waits) || waits[0].nonce < nonce) return nothing('in_doubt', waitsFor(waits));
    // The number before those that wait is free: until something has it, none of them can go in. Only the wallet's next one fills it.
    if (waits[0].nonce > nonce) {
      if (BigInt(nonce) !== next) return nothing('in_doubt', waitsFor(waits));
    }
    // From here on another one may take its number.
    else if (isNews(waits[0])) {
      const said = await nothing('in_doubt', waitsFor(waits, true));
      // Only whoever was told may do it with the next press.
      if (said.nothingSent) here.instead = waits[0].hash;
      return said;
    }
  } else if (BigInt(nonce) < used) return nothing('replaced');
  else if (BigInt(nonce) > next) return nothing('chain');
  // Something of this wallet that didn't go through us already waits under that number.
  else if (BigInt(nonce) < next) return nothing('in_doubt');
  if (BigInt(nonce) < used) return nothing('replaced');

  const kept = here.signed.get(what);
  if (kept) {
    const done = await handIn(kept.one, kept.raw);
    if (done !== 'fee_rose') return done;
    // It was turned down, so what comes now needs a press that is open.
    const since = await open();
    if (left()) return LOST;
    if (!since) return nothing('down');
    before = since.filter((one) => one.nonce === nonce);
  }

  const [needs, price, tip, has] = (
    await Promise.all([
      ask('eth_estimateGas', [{ from: address, to, data, value: `0x${value.toString(16)}` }]),
      ask('eth_gasPrice', []),
      ask('eth_maxPriorityFeePerGas', []),
      ask('eth_getBalance', [address, 'latest']),
    ])
  ).map(quantity) as (bigint | null)[];
  if (price === null || price === undefined || has === null || has === undefined) return nothing('down');
  if (has < value) return nothing('fee');
  if (needs === null || needs === undefined) return nothing(has === 0n ? 'fee' : 'chain');
  // Nothing that a network does takes no gas: such an answer is no answer.
  if (needs === 0n) return nothing('chain');
  // The gas is read a block before it is used, so there is a fifth more. The price may double until then, as far as the wallet can pay that.
  const gas = (needs * 6n) / 5n;
  const can = (has - value) / gas;
  /** Whatever has this number gives it up only for more. */
  const over = (of: (one: Handed) => bigint): bigint => largest(0n, ...before.map((one) => dearer(of(one))));
  const least = largest(
    price,
    over((one) => one.maxFeePerGas),
  );
  if (can < least || can === 0n) return nothing('fee');
  const most = MOST_FEE / gas;
  if (least > most) return nothing('chain');
  const maxFeePerGas = smallest(largest(price * 2n, least), can, most);
  const fields: Fields = Object.freeze({
    type: 'eip1559',
    chainId,
    to: viem.getAddress(to),
    value,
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
  if (left()) return LOST;
  const answer = await deps.sign(unsigned, () => door.maySign({ what: 'transaction', chainId, unsigned }));
  if (!answer.ok) return nothing(answer.failure);
  const raw = await exactly(viem, fields, address, answer.data);
  if (left()) return LOST;
  if (!raw) return nothing('not_as_shown');
  const { maxPriorityFeePerGas } = fields;
  const one: Handed = { hash: viem.keccak256(raw), nonce, call, to: fields.to, maxFeePerGas, maxPriorityFeePerGas, at: now() };
  here.signed.set(what, { one, raw });
  here.instead = null;
  const done = await handIn(one, raw);
  return done === 'fee_rose' ? nothing('fee_rose') : done;
}
