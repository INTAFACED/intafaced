/**
 * A transaction of the wallet that opens with a passkey. It is made here, from what the person confirmed. The provider signs exactly that and sends nothing.
 * Only our own service hands it in, and it keeps a row for each press: open, handed in or closed. `last-sent.ts` says what is known of those that went in, and
 * what comes next follows from that: the same one may go in again, and nothing else takes its number, or the next one, while nobody can say. Whatever went
 * in and isn't over counts, at every number: the same thing never goes out under a second one. Only a stop for protected money waits for nothing.
 */
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { madeWalletSendsOn, mostFeeOn } from '@intafaced/contracts/made-wallet-networks';
import type { ProtocolEmbeddedWalletMaySignInput } from '@intafaced/contracts/protocol-embedded-wallet-send';
import { isUnder, itself, quantityOf as quantity } from '@intafaced/contracts/in-a-block';
import { standing, waitsUntil, withRoom, type Ask, type Handed, type Hex } from './last-sent';
import { onWalletLeaving, visitNow } from './leaving';
import type { Kept } from './owner-ways';
import { LOST, NOT_THERE, nothingSent, type Press } from './nothing-sent';
import type {
  ClientFailure,
  ClientResult,
  NodeRead,
  NothingSent,
  NotKnown,
  SendResult,
  WaitsFor,
  WalletTransaction,
} from './provider-client';
import { canStillLand } from './what-became';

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
  /** Our service looks for what the network lost of this wallet, and hands the very same in once more. So nothing goes through twice by it. */
  again(chainId: number, wallet: string): Promise<void>;
  /** Who opens it, as the provider has it now. Null: no answer. Left out: nobody asks here. */
  kept?(): Promise<Kept | null>;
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

const AGAIN_MS = [500, 1_500, 4_000];
/** A node takes another one under the same number only for a tenth more. */
const dearer = (fee: bigint): bigint => (fee * 9n) / 8n + 1n;
const largest = (...all: bigint[]): bigint => all.reduce((a, b) => (a > b ? a : b));
const smallest = (...all: bigint[]): bigint => all.reduce((a, b) => (a < b ? a : b));
const isHex = (value: string): value is Hex => /^0x(?:[0-9a-fA-F]{2})*$/.test(value);
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** What this page keeps of a wallet on a network. None of it says what is out. It never leaves the memory, and goes with a sign-out. */
interface Here {
  /** What is signed and has no answer yet, by what it does: the very same one goes in again without another signature. */
  readonly signed: Map<string, { readonly one: Handed; readonly raw: Hex }>;
  /** Of these the person was told that they are sent, so another one may stand behind them. */
  readonly sure: Set<string>;
  /** What was offered for something urgent, also where our service never got it. */
  readonly offered: Handed[];
  /** The person was told that the next press goes out instead of this one. */
  instead: string | null;
  /** The number for which the network wanted more than was offered. */
  little: number | null;
}
const pages = new Map<string, Here>();
onWalletLeaving(() => pages.clear());
const pageOf = (key: string): Here => {
  const here = pages.get(key) ?? { signed: new Map(), sure: new Set(), offered: [], instead: null, little: null };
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

/**
 * Whether the person was told here that it is sent, and it isn't through for longer than anybody waits. After that it holds nothing back: it offered too
 * little, and behind it nothing would ever get through.
 */
const isSure = (one: Handed, now: number): boolean => now < waitsUntil([one]) && [...pages.values()].some(({ sure }) => sure.has(one.hash));

/**
 * The number that a press takes. Whatever waits longer than anybody waits for gives its number back, so that something else can take it: behind it nothing
 * would ever get through. One that this page called sent a moment ago keeps its number, and what comes next stands behind it. Something `urgent` takes the
 * first number that no block has. Nobody else reads this: it doesn't say what waits. Null: nobody could say.
 */
export async function nextNumber(
  { read, door, now = Date.now }: Pick<OwnerSendDeps, 'read' | 'door' | 'now'>,
  address: string,
  chainId: number,
  urgent?: true,
): Promise<number | null> {
  const visit = visitNow();
  const count = async (at: 'latest' | 'pending') =>
    visitNow() === visit ? quantity(await read('eth_getTransactionCount', [address, at], chainId).catch(() => null)) : null;
  if (urgent) {
    const first = await count('latest');
    return first === null || visitNow() !== visit ? null : Number(first);
  }
  const next = await count('pending');
  const used = next === null ? null : await count('latest');
  if (next === null || used === null || visitNow() !== visit) return null;
  if (next <= used) return Number(next);
  const handed = await door.handedIn(chainId, address, Number(used)).catch(() => null);
  if (visitNow() !== visit) return null;
  if (!handed) return Number(next);
  const held = new Set(handed.filter((one) => isSure(one, now())).map(({ nonce }) => nonce));
  const waiting = nextOf(handed.filter(({ nonce }) => BigInt(nonce) < next && !held.has(nonce)));
  return isSome(waiting) && now() >= waitsUntil(waiting) ? waiting[0].nonce : Number(next);
}

const AGAIN_AFTER_MS = 20_000;
const askedAgain = new Map<string, number>();
onWalletLeaving(() => askedAgain.clear());
/** Something has no answer yet. If the network lost it, it goes in again, so nobody is stuck behind it. Nobody waits for that. */
function goesInAgain({ door, now = Date.now }: Pick<OwnerSendDeps, 'door' | 'now'>, address: string, chainId: number): void {
  const key = `${address.toLowerCase()}:${chainId}`;
  if (now() < (askedAgain.get(key) ?? -Infinity) + AGAIN_AFTER_MS) return;
  askedAgain.set(key, now());
  void (async () => door.again(chainId, address))().catch(() => {});
}

/** `canStillLand` for the wallet that we made: our service knows all that it handed in, also what the network doesn't show. */
export async function stillOut(
  { read, door, now }: Pick<OwnerSendDeps, 'read' | 'door' | 'now'>,
  address: string,
  chainId: number,
  taking: number | null = null,
): Promise<boolean | null> {
  const visit = visitNow();
  const ask = async (method: string, params: unknown[]): Promise<unknown> =>
    visitNow() === visit ? read(method as Parameters<NodeRead>[0], params, chainId).catch(() => undefined) : undefined;
  const says = await canStillLand({ ask, address, handedIn: (from) => door.handedIn(chainId, address, from) }, taking);
  if (visitNow() !== visit) return null;
  if (says) goesInAgain({ door, now }, address, chainId);
  return says;
}

/** What is under way, by this key, in all tabs. A second one isn't left waiting: its passkey would be asked for long after its page gave up. */
const running = new Set<string>();
async function alone<T>(key: string, work: () => Promise<T>, taken: () => Promise<T>): Promise<T> {
  if (running.has(key)) return taken();
  running.add(key);
  try {
    if (typeof navigator === 'undefined' || !navigator.locks) return await work();
    return await navigator.locks.request(key, { ifAvailable: true }, async (lock) => (lock ? await work() : await taken()));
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

const pageKey = (walletId: string, chainId: number) => `if.embedded-wallet.send.${walletId}:${chainId}`;
/** One payment, whoever presses it and wherever: its own number, and what it does. */
const paymentKey = (key: string, { nonce, to, value, data }: WalletTransaction) =>
  `${key}:${nonce}:${to.toLowerCase()}:${quantity(value)}:${data.toLowerCase()}`;
const NEVER_COMES: SendResult = { ok: false, failure: 'replaced', neverComes: true };

type What = { readonly to: Hex; readonly value: bigint; readonly data: Hex };
/** Null: it can't be written down as a transaction. */
const readable = (viem: Viem, { to, value, data, nonce }: WalletTransaction): What | null => {
  const much = quantity(value);
  return viem.isAddress(to, { strict: false }) && isHex(data) && much !== null && Number.isSafeInteger(nonce) && nonce >= 0
    ? { to, data, value: much }
    : null;
};

/** What one payment asks the network and our service. For somebody who left it asks nothing more. */
function askerOf(
  { read, door }: Pick<OwnerSendDeps, 'read' | 'door'>,
  { chainId, press, visit }: { chainId: number; press: Press & { readonly call: string }; visit: number },
) {
  const { nonce, call, wallet: address } = press;
  const left = (): boolean => visitNow() !== visit;
  const ask: Ask = async (method, params) => (left() ? undefined : read(method, params, chainId).catch(() => undefined));
  const count = async (at: 'latest' | 'pending') => quantity(await ask('eth_getTransactionCount', [address, at]));
  const isOwn = (from: unknown): boolean => typeof from === 'string' && from.toLowerCase() === address.toLowerCase();
  /**
   * Another one of ours has its number, so deep that nothing takes it back. One that didn't come through us has nothing to show, so of that nobody can be
   * certain.
   */
  const isTaken = async (): Promise<boolean> => {
    const handed = await door.handedIn(chainId, address, nonce).catch(() => null);
    if (!handed || left()) return false;
    const those = handed.filter((one) => one.nonce === nonce);
    const its = those.filter((one) => one.call === call);
    for (const other of those.filter((one) => one.call !== call)) {
      const [receipt, sent] = await Promise.all([
        ask('eth_getTransactionReceipt', [other.hash]).then((answer) => itself(answer, other.hash, 'transactionHash')),
        ask('eth_getTransactionByHash', [other.hash]).then((answer) => itself(answer, other.hash, 'hash')),
      ]);
      const height = quantity(receipt?.blockNumber);
      if (!receipt || !sent || height === null) continue;
      if (!isOwn(receipt.from) || !isOwn(sent.from) || quantity(sent.nonce) !== BigInt(nonce)) continue;
      const own = await Promise.all(its.map(({ hash }) => ask('eth_getTransactionReceipt', [hash])));
      return own.every((answer) => answer === null) && (await isUnder(ask, height, receipt.blockHash)) && !left();
    }
    return false;
  };
  /** What became of this payment, which went in at least once. Null: it isn't settled, and it may go in again. */
  const became = async (its: readonly [Handed, ...Handed[]], usedThen?: bigint | null): Promise<Handed | SendResult | null> => {
    const is = await standing(ask, its, usedThen ?? (await count('latest')));
    if (left()) return LOST;
    if (is.is === 'may be on its way') return null;
    if (is.is !== 'can’t come any more') {
      if (is.one.call === call) return is.one;
      // Another one waits with its number.
      if (is.is === 'on its way') return null;
    }
    return (await isTaken()) ? NEVER_COMES : { ...LOST, look: address };
  };
  return { left, ask, count, became };
}

/** `sendsOn`: networks with real money where our service lets it send. */
type Sender = { readonly address: string; readonly walletId: string; readonly sendsOn?: readonly number[] | undefined };

export async function sendAsOwner(
  deps: OwnerSendDeps,
  { address, walletId, sendsOn }: Sender,
  asked: WalletTransaction,
): Promise<SendResult> {
  const { chainId, nonce } = asked;
  // By the list the whole beta goes by and what our service says, before anything is read and long before a passkey. Our service holds the same.
  if (!madeWalletSendsOn(chainId) && !sendsOn?.includes(chainId)) return NOT_THERE;
  const visit = visitNow();
  const key = pageKey(walletId, chainId);
  // The same payment again, in any tab, waits for nothing and says nothing of its own until the one before it has read its answer. So no page can hear
  // that nothing was sent while the next press of it is on its way out.
  return alone(
    paymentKey(key, asked),
    async () => {
      const pressed = { id: crypto.randomUUID(), wallet: address, nonce, call: null };
      const nothing = (press: Press, failure: ClientFailure) =>
        nothingSent((...one) => deps.door.close(...one), { chainId, press, visit }, failure);
      const viem = await deps.viem().catch(() => null);
      if (!viem) return nothing(pressed, 'down');
      const what = readable(viem, asked);
      const ceiling = quantity(asked.ceiling);
      // A limit that can't be read is no reason to go without one.
      if (!what || (asked.ceiling !== undefined && ceiling === null)) return nothing(pressed, 'refused');
      const press = { ...pressed, call: callOf(viem, { chainId, ...what }) };
      const [here, its] = [
        { here: pageOf(key), press, visit, ceiling, raise: asked.raise === true },
        { chainId, ...what },
      ];
      // Beside whatever else this wallet is at, also when that waits for a passkey in another tab.
      if (asked.urgent)
        return alone(
          `${key}:urgent`,
          () => sendUrgent({ ...deps, loaded: viem }, here, its),
          () => nothing(press, 'in_doubt'),
        );
      return alone(
        key,
        () => sendAlone({ ...deps, loaded: viem }, here, its),
        () => nothing(press, 'in_doubt'),
      );
    },
    async () => LOST,
  );
}

/**
 * What became of a payment whose answer got lost, for every screen that tells of it. It signs nothing and sends nothing. Where our service never handed it in,
 * it is closed for good first, so nobody hears that it never left while it still can.
 */
export async function whatBecame(
  deps: Pick<OwnerSendDeps, 'read' | 'door' | 'viem' | 'now'>,
  { address, walletId, sendsOn }: Sender,
  asked: WalletTransaction,
): Promise<SendResult> {
  const { chainId, nonce } = asked;
  if (!madeWalletSendsOn(chainId) && !sendsOn?.includes(chainId)) return NOT_THERE;
  const visit = visitNow();
  const key = pageKey(walletId, chainId);
  const viem = await deps.viem().catch(() => null);
  const what = viem && readable(viem, asked);
  if (!what) return LOST;
  const press = { id: crypto.randomUUID(), wallet: address, nonce, call: callOf(viem, { chainId, ...what }) };
  const { left, count, became } = askerOf(deps, { chainId, press, visit });
  const used = await count('latest');
  const handed = used === null || left() ? null : await deps.door.handedIn(chainId, address, nonce).catch(() => null);
  if (!handed || left()) return LOST;
  const those = handed.filter((one) => one.nonce === nonce);
  if (!isSome(those) || !those.some(({ call }) => call === press.call))
    return alone(
      paymentKey(key, asked),
      () => nothingSent((...one) => deps.door.close(...one), { chainId, press, visit }, 'replaced'),
      // It is pressed right now.
      async () => LOST,
    );
  const is = await became(those, used);
  if (left()) return LOST;
  if (is && 'hash' in is) {
    pageOf(key).sure.add(is.hash);
    return { ok: true, data: { hash: is.hash } };
  }
  if (is) return is;
  goesInAgain(deps, address, chainId);
  return { ...LOST, waits: { to: those[0].to, since: those[0].at, until: waitsUntil(those) } };
}

/** `ceiling`: the most the network may take, as the person read it. `raise`: this payment waits at the network, and more is offered for it. */
interface Pressed {
  readonly here: Here;
  readonly press: Press & { readonly call: string };
  readonly visit: number;
  readonly ceiling: bigint | null;
  readonly raise: boolean;
}
async function sendAlone(
  deps: OwnerSendDeps & { readonly loaded: Viem },
  { here, press, visit, ceiling, raise }: Pressed,
  { chainId, to, value, data }: { chainId: number } & What,
): Promise<SendResult> {
  const { door, loaded: viem, wait = later, now = Date.now } = deps;
  const { nonce, call, wallet: address } = press;
  const what = `${nonce}:${call}`;
  /** `left`: whoever pressed isn't signed in any more, or signed in anew. Nothing is asked or told for them after that. */
  const { left, ask, count, became } = askerOf(deps, { chainId, press, visit });
  const nothing = async (failure: ClientFailure, waits?: WaitsFor): Promise<NothingSent | NotKnown> => {
    const said = await nothingSent((...one) => door.close(...one), { chainId, press, visit }, failure, waits);
    // The one before it is out, so nobody says that nothing was sent. Only this press never went in.
    return raise && !said.nothingSent && !left() ? { ...said, unraised: failure } : said;
  };
  /** Turned away because of one that may be lost. That one goes in again once this press is closed: beside an open one of its number it doesn't. */
  const behind = async (failure: ClientFailure, these?: readonly [Handed, ...Handed[]]): Promise<SendResult> => {
    const said = await nothing(failure, these && waitsFor(these));
    if (!left()) goesInAgain(deps, address, chainId);
    return said;
  };

  /** Another one has the number of this payment, which went in before it. So nobody hears that nothing was sent, but this press is over. */
  const givesWay = async (waits: WaitsFor): Promise<SendResult> => {
    await behind('in_doubt');
    return left() ? LOST : { ...LOST, waits };
  };

  // The used ones are read before what went in, so whatever went in before that has its receipt by now.
  const used = await count('latest');
  const next = await count('pending');
  if (left()) return LOST;
  if (used === null || next === null) return nothing('down');
  const all = await door.open(chainId, press, Math.min(nonce, Number(used))).catch(() => null);
  if (left()) return LOST;
  // Without our service nobody can say what is out, and nothing is begun.
  if (!all) return nothing('down');

  /** This payment went in before. Two of one number can't both be in a block, so whichever of them it is, this is the answer. */
  const before = all.filter((one) => one.nonce === nonce);
  const waits = nextOf(all.filter((one) => BigInt(one.nonce) >= used && (one.nonce >= nonce || one.call === call || !isSure(one, now()))));
  /** The same thing under another number, where it can still go in, whatever the network shows of it. Beside this one it would be done twice. */
  const twin = all.find((one) => one.call === call && one.nonce !== nonce && BigInt(one.nonce) >= used);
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
  const told = async (its: readonly [Handed, ...Handed[]], usedThen?: bigint): Promise<SendResult | null> => {
    const is = await became(its, usedThen);
    // An earlier press is the answer, so this one is over. Left open, it would keep what the network lost from going in again. Only this one: another
    // device can be at the same payment. And the answer doesn't wait for that: by the time it is told, the last blocks could be others.
    if (is && !left()) void door.close(chainId, { ...press, call: null }).catch(() => null);
    return is && 'hash' in is ? sent(is.hash) : is;
  };
  /** Hands it in, the very same one again while nobody answers. */
  const handIn = async (one: Handed, raw: Hex): Promise<SendResult> => {
    for (let n = 0; ; n += 1) {
      if (left()) return LOST;
      const said = await door.handIn(chainId, press.id, raw).catch(() => ({ is: 'unknown' }) as const);
      if (said.is === 'sent') return sent(one.hash);
      if (said.is === 'no') {
        // Whatever comes after this is another press, which looks at everything anew.
        here.signed.delete(what);
        if (said.failure === 'fee_rose') here.little = nonce;
        return said.failure === 'twice' ? behind('twice') : nothing(said.failure);
      }
      const known = await told([one, ...before.filter(({ hash }) => hash !== one.hash)]);
      if (known) return known;
      const ms = AGAIN_MS[n];
      if (ms === undefined || left()) break;
      await wait(ms);
    }
    // Our service had this one before, and still the network has never seen it: with this signature it gets nowhere. Another one of the same number may.
    const isStuck = before.some(({ hash }) => hash === one.hash) && (await ask('eth_getTransactionByHash', [one.hash])) === null;
    if (isStuck) {
      here.signed.delete(what);
      // The same offer would give the same signature again, so the next one offers more.
      here.little = nonce;
    }
    return LOST;
  };

  const again = before.some((one) => one.call === call);
  // Nothing of it is out that more could be offered for. What a press sends for the first time the person has to have read first.
  if (raise && !again) return nothing('replaced');
  if (again && isSome(before)) {
    const is = raise ? await standing(ask, before, used) : null;
    if (left()) return LOST;
    // More is offered only for what no block has yet. One of them in a block is the answer, and nothing is signed.
    const known = is?.is === 'on its way' && is.one.call === call ? null : await told(before, used);
    if (known) return known;
    // What our service has had gets nowhere by going in again.
    if (raise && before.some(({ hash }) => hash === here.signed.get(what)?.one.hash)) here.signed.delete(what);
    // Something else took its number since. That one isn't pushed out by a press for this one as long as it may arrive, and after that not without a word.
    const other = before.filter((one) => one.call !== call);
    if (isSome(other)) {
      if (now() < waitsUntil(other)) return givesWay(waitsFor(other));
      if (isNews(other[0])) {
        here.instead = other[0].hash;
        return givesWay(waitsFor(other, true));
      }
      // What was signed before that one offers less than it does.
      if ((here.signed.get(what)?.one.at ?? 0) <= other[0].at) here.signed.delete(what);
    }
  } else if (twin) return behind('twice', [twin]);
  else if (isSome(waits)) {
    // Its receipt can be there a moment before it counts.
    const is = await standing(ask, waits, used);
    if (left()) return LOST;
    if (is.is === 'in a block' || now() < waitsUntil(waits) || waits[0].nonce < nonce) return behind('in_doubt', waits);
    // The number before those that wait is free: until something has it, none of them can go in. Only the wallet's next one fills it.
    if (waits[0].nonce > nonce) {
      if (BigInt(nonce) !== next) return behind('in_doubt', waits);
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
  if (kept) return handIn(kept.one, kept.raw);
  // Whatever is signed anew is one more that can go in.
  if (twin) return nothing('twice', waitsFor([twin]));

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
  // The price may double until it goes in, as far as the wallet can pay that.
  const gas = withRoom(needs);
  const can = (has - value) / gas;
  /** Whatever has this number gives it up only for more. One that the network has forgotten asks for nothing. */
  const over = (these: readonly Handed[], of: (one: Handed) => bigint): bigint => largest(0n, ...these.map((one) => dearer(of(one))));
  const seen = await Promise.all(before.map(async (one) => ((await ask('eth_getTransactionByHash', [one.hash])) === null ? [] : [one])));
  const there = seen.flat();
  const holds = there.length === 0 && next > BigInt(nonce) ? before : there;
  const least = largest(
    price,
    over(holds, (one) => one.maxFeePerGas),
  );
  if (can < least || can === 0n) return nothing('fee');
  const most = smallest(mostFeeOn(chainId), ceiling ?? mostFeeOn(chainId)) / gas;
  if (least > most) return nothing(ceiling === null ? 'chain' : 'fee_rose');
  const offers = (these: readonly Handed[]) => {
    const maxFeePerGas = smallest(
      largest(
        price * 2n,
        least,
        over(these, (one) => one.maxFeePerGas),
      ),
      can,
      most,
    );
    const maxPriorityFeePerGas = smallest(
      largest(
        tip ?? 0n,
        over(these, (one) => one.maxPriorityFeePerGas),
      ),
      maxFeePerGas,
    );
    return { maxFeePerGas, maxPriorityFeePerGas };
  };
  // Another node can still have one that this one forgot. It said so by wanting more, and gets that as far as the wallet can pay it.
  let wants = here.little === nonce ? before : holds;
  let offer = offers(wants);
  // The very same offer as one that got nowhere is the very same transaction, and gets nowhere either.
  const isSame = (one: Handed): boolean =>
    one.call === call && one.maxFeePerGas === offer.maxFeePerGas && one.maxPriorityFeePerGas === offer.maxPriorityFeePerGas;
  for (let same = before.find(isSame); same && !wants.includes(same); same = before.find(isSame)) {
    wants = [...wants, same];
    offer = offers(wants);
  }
  const fields: Fields = Object.freeze({
    type: 'eip1559',
    chainId,
    to: viem.getAddress(to),
    value,
    data,
    nonce,
    gas,
    ...offer,
  });
  const unsigned = viem.serializeTransaction(fields);
  if (left()) return LOST;
  const answer = await deps.sign(unsigned, () => door.maySign({ what: 'transaction', chainId, unsigned }));
  if (!answer.ok) return nothing(answer.failure);
  const raw = await exactly(viem, fields, address, answer.data);
  if (left()) return LOST;
  if (!raw) return nothing('not_as_shown');
  const one: Handed = { hash: viem.keccak256(raw), nonce, call, to: fields.to, ...offer, at: now() };
  here.signed.set(what, { one, raw });
  here.instead = null;
  here.little = null;
  return handIn(one, raw);
}

/** So long the same stop isn't sent a second time while the network has it. */
const ON_ITS_WAY_MS = 30_000;
/** So long somebody who stops something waits for our service's list. */
const LIST_MS = 3_000;
/**
 * A stop for protected money, and what its main key needs for it. Whatever has the number loses it to this one, so it offers more than each of them did, and
 * twice as much where nobody can say what that was. It never waits, and never hears that something else is in doubt.
 */
async function sendUrgent(
  deps: OwnerSendDeps & { readonly loaded: Viem },
  { here, press, visit }: { here: Here; press: Press & { call: string }; visit: number },
  { chainId, to, value, data }: { chainId: number } & What,
): Promise<SendResult> {
  const { door, loaded: viem, wait = later, now = Date.now } = deps;
  const { nonce, call, wallet: address } = press;
  const { left, ask, count } = askerOf(deps, { chainId, press, visit });
  const nothing = (failure: ClientFailure) => nothingSent((...one) => door.close(...one), { chainId, press, visit }, failure);
  const sent = (hash: string): SendResult => {
    if (left()) return LOST;
    here.sure.add(hash);
    return { ok: true, data: { hash } };
  };
  const [used, next, list] = await Promise.all([
    count('latest'),
    count('pending'),
    Promise.race([door.handedIn(chainId, address, nonce).catch(() => null), wait(LIST_MS).then(() => null)]),
  ]);
  if (left()) return LOST;
  if (used === null) return nothing('down');
  const listed = (list ?? []).filter((one) => one.nonce === nonce);
  const there = [...listed, ...here.offered.filter((one) => one.nonce === nonce && !listed.some(({ hash }) => hash === one.hash))];
  const own = newestFirst(there.filter((one) => one.call === call));
  if (isSome(own)) {
    const is = await standing(ask, own, used);
    if (left()) return LOST;
    if (is.is === 'in a block' || (is.is === 'on its way' && now() - own[0].at < ON_ITS_WAY_MS)) return sent(is.one.hash);
  }
  if (BigInt(nonce) < used) return nothing('replaced');

  const [needs, price, tip, has] = (
    await Promise.all([
      // In the newest block: what waits before it is what this takes the place of.
      ask('eth_estimateGas', [{ from: address, to, data, value: `0x${value.toString(16)}` }, 'latest']),
      ask('eth_gasPrice', []),
      ask('eth_maxPriorityFeePerGas', []),
      ask('eth_getBalance', [address, 'latest']),
    ])
  ).map(quantity) as (bigint | null)[];
  if (price === null || price === undefined || has === null || has === undefined) return nothing('down');
  if (has < value) return nothing('fee');
  if (!needs) return nothing(has === 0n ? 'fee' : 'chain');
  const gas = withRoom(needs);
  const [can, most] = [(has - value) / gas, mostFeeOn(chainId) / gas];
  if (can < price || can === 0n) return nothing('fee');
  if (price > most) return nothing('chain');
  const isBlind = here.little === nonce || (!isSome(there) && (next === null || next > BigInt(nonce)));
  const over = (fee: bigint, of: (one: Handed) => bigint): bigint => {
    const dearest = largest(isBlind ? fee : 0n, ...there.map(of));
    return largest(fee, isBlind ? 2n * dearest + 1n : dearest === 0n ? 0n : dearer(dearest));
  };
  const maxFeePerGas = smallest(
    over(price * 2n, (one) => one.maxFeePerGas),
    can,
    most,
  );
  const maxPriorityFeePerGas = smallest(
    over(tip ?? 0n, (one) => one.maxPriorityFeePerGas),
    maxFeePerGas,
  );
  const offer = { maxFeePerGas, maxPriorityFeePerGas };
  const fields: Fields = Object.freeze({ type: 'eip1559', chainId, to: viem.getAddress(to), value, data, nonce, gas, ...offer });
  const unsigned = viem.serializeTransaction(fields);
  if (left()) return LOST;
  const answer = await deps.sign(unsigned, () => door.maySign({ what: 'transaction', chainId, unsigned }));
  if (!answer.ok) return nothing(answer.failure);
  const raw = await exactly(viem, fields, address, answer.data);
  if (left()) return LOST;
  if (!raw) return nothing('not_as_shown');
  const one: Handed = { hash: viem.keccak256(raw), nonce, call, to: fields.to, ...offer, at: now() };
  here.offered.push(one);
  here.little = null;
  for (const ms of [...AGAIN_MS, null]) {
    if (left()) return LOST;
    const said = await door.handIn(chainId, press.id, raw).catch(() => ({ is: 'unknown' }) as const);
    if (said.is === 'sent') return sent(one.hash);
    if (said.is === 'no') {
      // The next press offers twice as much as this one did.
      if (said.failure === 'fee_rose') here.little = nonce;
      return nothing(said.failure);
    }
    const is = await standing(ask, [one], null);
    if (is.is === 'in a block' || is.is === 'on its way') return sent(one.hash);
    if (ms !== null) await wait(ms);
  }
  return LOST;
}
