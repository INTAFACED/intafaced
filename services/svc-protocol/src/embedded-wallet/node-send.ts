import { quantityOf } from '@intafaced/contracts/in-a-block';
import { madeWalletSendsOn, mostFeeOn } from '@intafaced/contracts/made-wallet-networks';
import { WALLET_NODE_DOWN, WALLET_NODE_NO_WALLET, WALLET_NODE_UNSET } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  WALLET_KEY_SIGN_IN_AGAIN,
  WALLET_SEND_CLOSED,
  WALLET_SEND_FEE,
  WALLET_SEND_FREEZE_UNREAD,
  WALLET_SEND_FROZEN,
  WALLET_SEND_LIMIT_UNREAD,
  WALLET_SEND_OFF,
  WALLET_SEND_OVER_DAY,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_STOPPED,
  WALLET_SEND_TOO_MANY,
  WALLET_SEND_TWICE,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import {
  FeeCapTooLowError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  TipAboveFeeCapError,
  toHex,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { handInLimit } from '../keeper/hand-in.js';
import { isUrgent } from '../keeper/sends.js';
import { EmbeddedWalletRefusedError, type EmbeddedWalletRow, type EmbeddedWalletStore } from './embedded.js';
import { exitOf, type Call } from './exits.js';
import type { SignatureCounter } from './may-sign.js';
import { RealMoneyRefusedError } from '@intafaced/real-money-lock';
import { askNode, nodePost, nodesAt, type NodeAt, type NodePost, type WalletNodes } from './node-read.js';
import { moveOf, type SendLock } from './real-sends.js';
import { signedOf, whatIsOver, type SendStore, type Verdict } from './sends.js';
import type { Act, MayLeave } from './while-paused.js';

export interface WalletNodeSendDeps {
  /** Who has which wallet. A person can have two. */
  readonly walletOf: (userId: string, address: string) => Promise<EmbeddedWalletRow | null>;
  readonly nodes: () => WalletNodes;
  readonly post?: NodePost;
  /** `what`: the hash of what stands under the signature, so one thing signed in two ways is one. */
  readonly mayHandIn?: (userId: string, what: string) => boolean | Promise<boolean>;
  readonly sends: SendStore;
  /** Every signature of a wallet at the paid provider is paid for. Throws when this one had no room. */
  readonly counted: SignatureCounter['sent'];
  /** Asked right before one goes out that the network doesn't know yet. */
  readonly staysHere: MayLeave;
  /** Where protected accounts are kept on that network: a stop or a sign of life there waits for nothing. */
  readonly keeperOn: (chainId: number) => Address | null;
  /** Whether that is this person's own main key. What it needs for the fee of a stop waits for nothing either. */
  readonly isOwnKey: (userId: string, chainId: number, key: Address) => Promise<boolean>;
  readonly now?: () => Date;
}

const no = (why: string) => new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, `${why} Nothing was sent.`);

export const closedAlready = () =>
  new EmbeddedWalletRefusedError(WALLET_SEND_CLOSED, 'It was pressed again since, or it came too late. This one doesn’t go in.');

/** Right before a made wallet signs something, and once more before that goes out: throws when it has to stay here. */
export async function leaves(staysHere: MayLeave, userId: string, act: Act): Promise<void> {
  const why = await staysHere(userId, act, null);
  if (why === null) return;
  if (why === 'unanswered' || why === 'unread')
    throw new EmbeddedWalletRefusedError(WALLET_SEND_FREEZE_UNREAD, 'Nobody could say whether the account is frozen. Nothing was sent.');
  if (why === 'frozen') throw new EmbeddedWalletRefusedError(WALLET_SEND_FROZEN, 'This person’s account is frozen. Nothing was sent.');
  if (why === 'stopped')
    throw new EmbeddedWalletRefusedError(WALLET_SEND_STOPPED, 'Payments are stopped for everybody right now. Nothing was sent.');
  if (why === 'off') throw new EmbeddedWalletRefusedError(WALLET_SEND_OFF, 'This person stopped payments. Nothing was sent.');
  if (why === 'over day')
    throw new EmbeddedWalletRefusedError(
      WALLET_SEND_OVER_DAY,
      'That is more than this person’s limit for a day lets go. Nothing was sent.',
    );
  if (why === 'limit unanswered')
    throw new EmbeddedWalletRefusedError(WALLET_SEND_LIMIT_UNREAD, 'Nobody could say what the limit for a day leaves. Nothing was sent.');
  if (why === 'sign in again')
    throw new EmbeddedWalletRefusedError(WALLET_KEY_SIGN_IN_AGAIN, 'That goes only within ten minutes of signing in. Nothing was changed.');
  throw no('This wallet can’t do that yet.');
}

const nobodys = () =>
  new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet that sends here. Nothing was sent.');

/** The wallets of a person that we made, each by its address. */
export const walletsOf =
  (...stores: readonly (Pick<EmbeddedWalletStore, 'find'> | undefined)[]): WalletNodeSendDeps['walletOf'] =>
  async (userId, address) => {
    const rows = await Promise.all(stores.map((store) => store?.find(userId)));
    return rows.find((row) => row?.address.toLowerCase() === address.toLowerCase()) ?? null;
  };
/** Throws when it is somebody else's: another tab may have signed them in. */
export async function theirs(walletOf: WalletNodeSendDeps['walletOf'], userId: string, address: string): Promise<EmbeddedWalletRow> {
  const wallet = await walletOf(userId, address);
  if (!wallet) throw nobodys();
  return wallet;
}

/** Where a made wallet may send. `lock`: money is real there, and it holds what may leave. Null: money there is worth nothing. */
export function nodeThatSends(nodes: () => WalletNodes, chainId: number): { readonly url: NodeAt; readonly lock: SendLock | null } {
  const set = nodes();
  const url = nodesAt(set, chainId);
  const lock = (set.kind === 'set' && set.real?.urls.has(chainId) && set.real.lock) || null;
  if (!madeWalletSendsOn(chainId) && !lock)
    throw new EmbeddedWalletRefusedError(WALLET_SEND_REAL_NETWORK, 'This wallet sends on practice networks only. Nothing was sent.');
  if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${chainId}. Nothing was sent.`);
  return { url, lock };
}
/** What takes nothing out of the wallet asks no lock: it has to go also once a release has ended. */
export async function heldByLock(
  lock: SendLock | null,
  ask: 'check' | 'take',
  { wallet, nonce, chainId, keeper, ...call }: Call & { wallet: Address; nonce: number; chainId: number; keeper: Address | null },
): Promise<void> {
  if (!lock || (call.value === 0n && exitOf(call, { chainId, wallet, keeper }))) return;
  try {
    await lock[ask](moveOf(wallet, nonce, { chainId, ...call }));
  } catch (err) {
    if (!(err instanceof RealMoneyRefusedError)) throw err;
    throw new EmbeddedWalletRefusedError(WALLET_SEND_REAL_NETWORK, `${err.message}. Nothing was sent.`);
  }
}
/** The page holds the same. Nobody else's word for a fee counts here either. */
export function holdsFee(raw: string, chainId: number): void {
  if (!isTypeTwo(raw)) throw no('Only a transaction of type 2 is taken.');
  const { gas = 0n, maxFeePerGas = 0n } = parseTransaction(raw);
  if (gas * maxFeePerGas > mostFeeOn(chainId)) throw no('Its fee could be more than any transaction here may cost.');
}

const isTypeTwo = (raw: string): raw is TransactionSerialized & Hex => /^0x02(?:[0-9a-fA-F]{2})+$/.test(raw);

/** Who signed it, or what is wrong with it. We are no open relay: it is for this network, and whoever asks has to own the wallet that signed it. */
async function signerOf(raw: TransactionSerialized & Hex, chainId: number): Promise<{ signer: Address } | { wrong: string }> {
  try {
    const tx = parseTransaction(raw);
    if (tx.chainId !== chainId) return { wrong: 'It is for another network.' };
    if (!tx.to) return { wrong: 'It goes to nobody.' };
    if ('accessList' in tx && tx.accessList?.length) return { wrong: 'It has an access list.' };
    return { signer: await recoverTransactionAddress({ serializedTransaction: raw }) };
  } catch {
    return { wrong: 'It can’t be read, or nobody signed it.' };
  }
}

const notKnown = () => new Error('whether the transaction went out is not known');

/** What stands under the signature: the count goes by that. */
function unsignedOf(signed: TransactionSerialized & Hex): Hex {
  const { chainId = 0, nonce, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas } = parseTransaction(signed);
  return serializeTransaction({ type: 'eip1559', chainId, nonce, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas });
}

/** By these a node says that the transaction itself can't be on its way. Every other answer says nothing about where it is. */
const NEVER_WENT = [InsufficientFundsError, IntrinsicGasTooHighError, IntrinsicGasTooLowError, TipAboveFeeCapError];
/** Nor by these, and with a higher fee the same thing goes. */
const OFFERS_TOO_LITTLE = [FeeCapTooLowError.nodeMessage, /underpriced/i];

const isOneOf = (result: unknown, hash: string): boolean =>
  typeof result === 'object' &&
  result !== null &&
  'hash' in result &&
  typeof result.hash === 'string' &&
  result.hash.toLowerCase() === hash;
/** Whether the node stands on that network. */
const standsOn = ({ result }: { result?: unknown }, chainId: number): boolean =>
  typeof result === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(result) && Number(BigInt(result)) === chainId;

/** Every node of that network gets it. `taken`: one of them has it now. Otherwise why each of them doesn't, null for one that didn't say. */
async function giveOut(
  post: NodePost,
  { url, chainId }: { url: NodeAt; chainId: number },
  raw: string,
  hash: string,
): Promise<'taken' | readonly (string | null)[]> {
  const answers = await Promise.all(
    (typeof url === 'string' ? [url] : url).map((one) =>
      askNode(post, { url: one, chainId, method: 'eth_sendRawTransaction', params: [raw] }).catch(() => null),
    ),
  );
  if (answers.some((one) => typeof one?.result === 'string' && one.result.toLowerCase() === hash)) return 'taken';
  return answers.map((one) => one?.error?.message ?? null);
}

/**
 * Hands a signed transaction to our node, while the press it belongs to is open. The same one twice goes in once, and both times this says so. It is noted
 * before the node gets it, so whoever lost the answer finds it. What does the same as one that can still go in under another number is turned away. While
 * nobody can say whether it went, it throws without a code. What it throws never carries the transaction, so no log does.
 */
export function walletNodeSender(deps: WalletNodeSendDeps) {
  const {
    walletOf,
    nodes,
    post = nodePost,
    mayHandIn = handInLimit(),
    sends,
    counted,
    staysHere,
    keeperOn,
    isOwnKey,
    now = () => new Date(),
  } = deps;
  return async (userId: string, { id, chainId, signed }: { id: string; chainId: number; signed: string }): Promise<{ hash: Hex }> => {
    const { url, lock } = nodeThatSends(nodes, chainId);
    if (!isTypeTwo(signed)) throw no('Only a transaction of type 2 is taken.');
    const by = await signerOf(signed, chainId);
    if ('wrong' in by) throw no(by.wrong);
    const wallet = await theirs(walletOf, userId, by.signer);
    if (lock && wallet.test) throw nobodys();
    holdsFee(signed, chainId);
    const of = { wallet: wallet.address, chainId };
    const keeper = keeperOn(chainId);
    const { to, value = 0n, data = '0x', nonce = 0 } = parseTransaction(signed);
    const feeFor = to ? exitOf({ to, value, data }, { chainId, wallet: of.wallet, keeper })?.feeFor : null;
    const isStop = keeper !== null && value === 0n && to?.toLowerCase() === keeper.toLowerCase() && isUrgent(data);
    const one = signedOf(signed, chainId, isStop || (!!feeFor && (await isOwnKey(userId, chainId, feeFor).catch(() => false))));
    const { hash } = one;
    if (!one.urgent && !(await mayHandIn(userId, keccak256(unsignedOf(signed)))))
      throw new EmbeddedWalletRefusedError(
        WALLET_SEND_TOO_MANY,
        'So many were sent within an hour that this one has to wait. Nothing was sent.',
      );
    const ask = (method: string, params: unknown[]) => askNode(post, { url, chainId, method, params });
    if (!standsOn(await ask('eth_chainId', []), chainId))
      throw new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `The node for chain ${chainId} is on another one. Nothing was sent.`);
    // Only the transaction itself is an answer. Any other word for it could mean anything.
    const known = () =>
      ask('eth_getTransactionByHash', [hash]).then(
        ({ result }) => isOneOf(result, hash),
        () => false,
      );
    const read = async (method: string, params: unknown[]) => (await ask(method, params)).result;
    const isThere = await known();
    // Unread, none of them is over. One that nothing speaks against goes all the same.
    const over = one.urgent ? null : await whatIsOver({ ask: read, sends }, of, one).catch(() => null);
    const isOver = over ?? (() => false);
    const press = { ...of, id };
    /**
     * A no speaks for this try alone. When another try of the very same transaction went in, nobody can say that nothing was sent, so it is no answer then. Unread
     * counts as that too.
     */
    const isOut = () =>
      sends.handedIn(of, nonce).then(
        (all) => all.some((it) => it.hash === hash),
        () => true,
      );
    let said: Verdict | null = null;
    const goesOn = (verdict: Verdict): void => {
      said = verdict;
      if (verdict === 'twin' && !over)
        throw new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `What waits on chain ${chainId} can’t be read. Nothing more was sent.`);
      if (verdict === 'twin')
        throw new EmbeddedWalletRefusedError(
          WALLET_SEND_TWICE,
          'The same thing can still go in under another number, or has just gone in again. This one doesn’t go in.',
        );
      if (verdict !== 'handed in') throw closedAlready();
    };
    try {
      // Before anybody counts it: what doesn't go takes nothing of a limit.
      if (!isThere) goesOn(await sends.claim(press, one, isOver));
      if (!wallet.test) await counted(userId, { chainId, unsigned: unsignedOf(signed) }, now());
      if (!isThere)
        await leaves(staysHere, userId, {
          is: 'transaction',
          chainId,
          from: of.wallet,
          to: to ?? one.to,
          value: toHex(value),
          data,
          nonce,
        });
      // Written down as gone before it is. It stays so, whatever becomes of it: counted for nothing is the safe side, and the next try of it counts no more.
      if (to) await heldByLock(lock, 'take', { ...of, keeper, nonce, to, value, data });
      goesOn(await sends.handIn(press, one, isOver));
    } catch (err) {
      // Whoever hears no is asked anew for the next one. Left open, this one could go in later without them, and would keep its number from everything else.
      // The same where something urgent has its number: that one couldn't go in again while this one is open.
      if (err instanceof EmbeddedWalletRefusedError && (err.code !== WALLET_SEND_CLOSED || said === 'gave way'))
        await sends.close({ ...press, nonce, call: null }).catch(() => undefined);
      if (err instanceof EmbeddedWalletRefusedError && (said === null || said === 'handed in') && (await isOut())) throw notKnown();
      throw err;
    }
    if (isThere || (await known())) return { hash };
    const given = await giveOut(post, { url, chainId }, signed, hash);
    if (given === 'taken' || (await known())) return { hash };
    // Only if each of them says so. One that said nothing may have it.
    const isLittle = (why: string | null): boolean => why !== null && OFFERS_TOO_LITTLE.some((words) => words.test(why));
    const isNever = (why: string | null): boolean => why !== null && NEVER_WENT.some(({ nodeMessage }) => nodeMessage.test(why));
    const little = given.some(isLittle);
    if (given.every((why) => isLittle(why) || isNever(why))) {
      await sends.neverWent(of, hash);
      if (little) throw new EmbeddedWalletRefusedError(WALLET_SEND_FEE, 'The network takes more for it by now.');
      throw new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, 'The network turned it down.');
    }
    throw notKnown();
  };
}

/** So long the same wallet isn't looked through again. */
const LOOKS_MS = 15_000;
/**
 * Hands in once more what the network lost of a wallet: the very same bytes, so none of it can go through twice. Only the newest of each number, and from the
 * lowest up, because the higher ones wait for it. One from before a freeze, or before the account came back, stays where it is: that takes a new yes. Whatever
 * can't be read stays there too. It says how many went in.
 */
export function walletSendsAgain({
  walletOf,
  nodes,
  post = nodePost,
  sends,
  staysHere,
  keeperOn,
  now = () => new Date(),
}: Pick<WalletNodeSendDeps, 'walletOf' | 'nodes' | 'post' | 'sends' | 'staysHere' | 'keeperOn' | 'now'>) {
  const looked = new Map<string, number>();
  return async (
    { userId, sid }: { userId: string; sid: string },
    { chainId, wallet: address }: { chainId: number; wallet: string },
  ): Promise<{ wentIn: number }> => {
    const { url, lock } = nodeThatSends(nodes, chainId);
    const wallet = await theirs(walletOf, userId, address);
    if (lock && wallet.test) throw nobodys();
    const of = { wallet: wallet.address, chainId };
    const key = `${of.wallet.toLowerCase()}:${chainId}`;
    const at = now().getTime();
    for (const [one, then] of looked) if (then <= at - LOOKS_MS) looked.delete(one);
    if (looked.has(key)) return { wentIn: 0 };
    looked.set(key, at);
    const ask = async (method: string, params: unknown[]) =>
      askNode(post, { url, chainId, method, params }).catch(() => ({ result: undefined }));
    if (!standsOn(await ask('eth_chainId', []), chainId)) return { wentIn: 0 };
    const used = quantityOf((await ask('eth_getTransactionCount', [of.wallet, 'latest'])).result);
    if (used === null) return { wentIn: 0 };
    let wentIn = 0;
    for (const { hash, raw, to, urgent, agoMs } of await sends.kept(of, Number(used))) {
      // Null is the network's own word that it has nothing. No answer is none.
      if ((await ask('eth_getTransactionByHash', [hash])).result !== null) continue;
      const { value = 0n, data = '0x', nonce = 0 } = parseTransaction(raw as TransactionSerialized & Hex);
      const act: Act = { is: 'transaction', chainId, from: of.wallet, to, value: toHex(value), data, nonce };
      const held = await staysHere(userId, act, urgent ? null : { at: new Date(now().getTime() - agoMs), sessionId: sid }).catch(
        () => 'unanswered',
      );
      if (held !== null) continue;
      const isFree = await heldByLock(lock, 'take', { ...of, keeper: keeperOn(chainId), nonce, to, value, data }).then(
        () => true,
        () => false,
      );
      if (!isFree || !(await sends.again(of, hash))) continue;
      if ((await giveOut(post, { url, chainId }, raw, hash)) === 'taken') wentIn += 1;
    }
    return { wentIn };
  };
}
