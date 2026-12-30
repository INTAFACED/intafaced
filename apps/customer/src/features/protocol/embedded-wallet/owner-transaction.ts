/**
 * A transaction of the wallet that opens with a passkey. It is made here, from what the person confirmed. The provider signs exactly that and sends nothing,
 * so until our own service gets it, it is certain that nothing left. From then on `last-sent.ts` says what is known of it, and what comes next follows from
 * that: the same one may go in again, and nothing else takes its number, or the next one, while nobody can say.
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn, type ProtocolEmbeddedWalletMaySignInput } from '@intafaced/contracts/protocol-embedded-wallet-send';
import { standing, waitsUntil, type Handed, type Hex, type Standing } from './last-sent';
import { onWalletLeaving, visitNow } from './leaving';
import { LOST, pressOf, type Told } from './nothing-sent';
import type { ClientFailure, ClientResult, NodeRead, SendResult, WaitsFor, WalletTransaction } from './provider-client';

type Viem = typeof import('./provider-client-viem');

/** What of our service a wallet needs that is opened with a passkey: every signature of it is paid for. */
export interface WalletDoor {
  /**
   * Counts one signature for exactly this among what may be signed this month. It gets the thing itself, and reads in it whether it only takes something
   * away. Null: it is counted, and may be signed.
   */
  maySign(what: ProtocolEmbeddedWalletMaySignInput): Promise<ClientFailure | null>;
  /** What our service handed in for this person, newest first, and for which wallet. Null: it doesn't answer. */
  handedIn(chainId: number): Promise<Told | null>;
  /**
   * When this one isn't in that list, no earlier press for it goes in any more, from any tab or device. Answers like `handedIn`. `call` null: everything
   * with that number.
   */
  close(chainId: number, one: { readonly nonce: number; readonly call: string | null }): Promise<Told | null>;
  /** `closed`: what this press heard at its start. `no`: it surely isn't on its way. `unknown`: it may be. */
  handIn(
    chainId: number,
    signed: string,
    closed: number,
  ): Promise<{ is: 'sent' } | { is: 'no'; failure: ClientFailure } | { is: 'unknown' }>;
}

export interface OwnerSendDeps {
  readonly read: NodeRead;
  readonly door: WalletDoor;
  readonly viem: () => Promise<Viem>;
  /**
   * Asks the passkey, then `count`, and then the provider, which gets nothing when that names a reason. What comes back is the signed transaction as the
   * provider wrote it, unchecked. `down` without `nothingSent`: the provider may have signed it.
   */
  readonly sign: (unsigned: string, count: () => Promise<ClientFailure | null>) => Promise<ClientResult<unknown>>;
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
  /** The person was told that the next press goes out instead of this one. */
  instead: string | null;
}
const pages = new Map<string, Here>();
onWalletLeaving(() => pages.clear());
const pageOf = (key: string): Here => {
  const here = pages.get(key) ?? { handed: [], signed: new Map(), sure: new Set(), instead: null };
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
    const told = await handedIn(chainId);
    if (visitNow() !== visit) return undefined;
    if (!told?.wallet || String(params[0]).toLowerCase() !== told.wallet.toLowerCase()) return said;
    const held = new Set(told.handed.filter(isSure).map(({ nonce }) => nonce));
    const waiting = nextOf(told.handed.filter(({ nonce }) => BigInt(nonce) >= used && BigInt(nonce) < next && !held.has(nonce)));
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
  const { chainId, nonce } = asked;
  const key = `if.embedded-wallet.send.${walletId}:${chainId}`;
  const visit = visitNow();
  const here = pageOf(key);
  const known = { call: null as Hex | null };
  const press = pressOf({
    address,
    nonce,
    visit,
    call: () => known.call,
    handedIn: () => deps.door.handedIn(chainId),
    close: () => deps.door.close(chainId, { nonce, call: known.call }),
    known: () => here.handed,
  });
  // By the list the whole beta goes by, before anything of the network is read and long before a passkey. Our service holds the same.
  if (!madeWalletSendsOn(chainId)) {
    const said = await press.nothing('real_network');
    return said.nothingSent ? said : { ok: false, failure: 'real_network' };
  }
  const what = JSON.stringify([nonce, asked.to.toLowerCase(), String(quantity(asked.value)), asked.data.toLowerCase()]);
  return alone(
    key,
    what,
    () => sendAlone(deps, { address, here, press, known }, { ...asked }),
    // What another tab sends in this moment may be this very one.
    async (by) => {
      if (by === null || by === what) return LOST;
      const [viem, value] = [await deps.viem().catch(() => null), quantity(asked.value)];
      if (viem && value !== null) known.call = callOf(viem, { ...asked, value });
      return press.nothing('in_doubt');
    },
  );
}

async function sendAlone(
  deps: OwnerSendDeps,
  { address, here, press, known }: { address: string; here: Here; press: ReturnType<typeof pressOf<Handed>>; known: { call: Hex | null } },
  { chainId, to, value, data, nonce }: WalletTransaction,
): Promise<SendResult> {
  const { read, door, wait = later, now = Date.now } = deps;
  const { left, nothing } = press;
  let viem: Viem;
  try {
    viem = await deps.viem();
  } catch {
    return nothing('down');
  }
  const worth = quantity(value);
  if (!viem.isAddress(to, { strict: false }) || !isHex(data) || worth === null || !Number.isSafeInteger(nonce) || nonce < 0)
    return nothing('refused');
  /** Nothing is asked any more for somebody who left. */
  const ask = async (method: Parameters<NodeRead>[0], params: unknown[]) =>
    left() ? undefined : read(method, params, chainId).catch(() => undefined);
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
  const call = callOf(viem, { chainId, to, value: worth, data });
  known.call = call;

  const used = await count('latest');
  const [next, told] = await Promise.all([count('pending'), press.hear()]);
  if (left()) return nothing('refused');
  // Without our service nobody can say what is out, and nothing is begun.
  if (told === null) return nothing('down');
  if (!press.isOurs(told)) return LOST;
  const theirs = told.handed;
  const all = newestFirst([...theirs, ...here.handed.filter(({ hash }) => !theirs.some((one) => one.hash === hash))]);

  /** This very press went in before. Two of one number can't both be in a block, so whichever of them it is, this is the answer. */
  const before = all.filter((one) => one.nonce === nonce);
  const again = before.some((one) => one.call === call);
  /** Those that nobody heard of again, and whatever has the number that is asked for. */
  const open = all.filter(
    (one) => (used === null || BigInt(one.nonce) >= used) && (one.nonce >= nonce || one.call === call || !here.sure.has(one.hash)),
  );
  const waits = nextOf(open);
  const waitsFor = (these: readonly [Handed, ...Handed[]], instead = false): WaitsFor => ({
    to: these[0].to,
    since: these[0].at,
    until: waitsUntil(these),
    ...(instead ? { instead } : {}),
  });
  /** Two of one number: only one can go in. That is said once, before anything is signed in the place of `one`. */
  const isNews = ({ hash }: Handed): boolean => here.instead !== hash;
  const sent = (hash: string): SendResult => {
    here.sure.add(hash);
    here.signed.delete(hash);
    return { ok: true, data: { hash } };
  };
  /** What the person hears of it. Null: it isn't settled, and it may be tried again. */
  const became = async (is: Standing): Promise<SendResult | null> => {
    if (is.is === 'may be on its way') return null;
    if (is.is !== 'can’t come any more' && is.one.call === call) return sent(is.one.hash);
    // Another one has its number.
    if (is.is === 'on its way') return null;
    return (await usedForGood()) ? nothing('replaced', { gone: before }) : LOST;
  };
  if (used === null || next === null) return isSome(waits) ? nothing('in_doubt', { waits: waitsFor(waits) }) : nothing('down');

  /** Hands it in, the very same one again while nobody answers. `fee_rose`: it surely isn't there and can't get there any more. */
  const handIn = async (one: Handed, signed: Hex, tried: boolean): Promise<SendResult | 'fee_rose'> => {
    press.given();
    for (let n = 0; ; n += 1) {
      if (left()) return LOST;
      const said = await door.handIn(chainId, signed, press.closed()).catch(() => ({ is: 'unknown' }) as const);
      if (said.is === 'sent') return sent(one.hash);
      // A refusal is certain only for the first try: an earlier one of the same may be on its way. So this one holds up nothing else.
      if (said.is === 'no' && n === 0 && !tried) {
        forgotten(here, one.hash);
        return nothing(said.failure);
      }
      const is = await look([one, ...before.filter(({ hash }) => hash !== one.hash)]);
      const known = await became(is);
      if (known) return known;
      if (left()) return LOST;
      // Also when it is another one of its number that waits there: that asks for more than this one offers.
      if (said.is === 'no' && said.failure === 'fee_rose') return 'fee_rose';
      const ms = AGAIN_MS[n];
      if (ms === undefined) return LOST;
      await wait(ms);
    }
  };

  if (again && isSome(before)) {
    const known = await became(await look(before, used));
    if (left()) return LOST;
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
    const kept = before.find((one) => one.call === call && here.signed.has(one.hash));
    if (kept) {
      const done = await handIn(kept, here.signed.get(kept.hash)!, true);
      if (done !== 'fee_rose') return done;
    }
  } else if (isSome(waits)) {
    // Its receipt can be there a moment before it counts.
    const is = await look(waits, used);
    if (left()) return nothing('refused');
    if (is.is === 'in a block' || now() < waitsUntil(waits) || waits[0].nonce < nonce)
      return nothing('in_doubt', { waits: waitsFor(waits) });
    // The number before those that wait is free: until something has it, none of them can go in. Only the wallet's next one fills it.
    if (waits[0].nonce > nonce) {
      if (BigInt(nonce) !== next) return nothing('in_doubt', { waits: waitsFor(waits) });
    }
    // From here on another one may take its number.
    else if (isNews(waits[0])) {
      const said = await nothing('in_doubt', { waits: waitsFor(waits, true) });
      // Only whoever was told may do it with the next press.
      if (said.nothingSent) here.instead = waits[0].hash;
      return said;
    }
  } else if (BigInt(nonce) < used) return nothing('replaced');
  else if (BigInt(nonce) > next) return nothing('chain');
  // Something of this wallet that didn't go through us already waits under that number.
  else if (BigInt(nonce) < next) return nothing('in_doubt');
  if (BigInt(nonce) < used) return nothing('replaced');

  const [needs, price, tip, has] = (
    await Promise.all([
      ask('eth_estimateGas', [{ from: address, to, data, value: `0x${worth.toString(16)}` }]),
      ask('eth_gasPrice', []),
      ask('eth_maxPriorityFeePerGas', []),
      ask('eth_getBalance', [address, 'latest']),
    ])
  ).map(quantity) as (bigint | null)[];
  if (left()) return nothing('refused');
  if (price === null || price === undefined || has === null || has === undefined) return nothing('down');
  if (has < worth) return nothing('fee');
  if (needs === null || needs === undefined) return nothing(has === 0n ? 'fee' : 'chain');
  // Nothing that a network does takes no gas: such an answer is no answer.
  if (needs === 0n) return nothing('chain');
  // The gas is read a block before it is used, so there is a fifth more. The price may double until then, as far as the wallet can pay that.
  const gas = (needs * 6n) / 5n;
  const can = (has - worth) / gas;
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
  const answer = await deps.sign(unsigned, () => door.maySign({ what: 'transaction', chainId, unsigned }));
  if (answer.ok || (answer.failure === 'down' && !answer.nothingSent)) press.given();
  if (!answer.ok) return nothing(answer.failure);
  const signed = await exactly(viem, fields, address, answer.data);
  if (!signed) return { ok: false, failure: 'not_as_shown' };
  if (left()) return nothing('refused');
  const { maxPriorityFeePerGas } = fields;
  const one: Handed = { hash: viem.keccak256(signed), nonce, call, to: fields.to, maxFeePerGas, maxPriorityFeePerGas, at: now() };
  here.handed = [one, ...here.handed].slice(0, KEPT);
  here.signed.set(one.hash, signed);
  here.instead = null;
  const done = await handIn(one, signed, false);
  return done === 'fee_rose' ? LOST : done;
}
