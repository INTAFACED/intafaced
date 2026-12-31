import { madeWalletSendsOn } from '@intafaced/contracts/made-wallet-networks';
import { WALLET_NODE_DOWN, WALLET_NODE_NO_WALLET, WALLET_NODE_UNSET } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  WALLET_SEND_CLOSED,
  WALLET_SEND_FEE,
  WALLET_SEND_FREEZE_UNREAD,
  WALLET_SEND_FROZEN,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
  WALLET_SEND_TWICE,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import {
  FeeCapTooLowError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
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
import { exitOf } from './exits.js';
import type { SignatureCounter } from './may-sign.js';
import { askNode, nodePost, type NodePost, type WalletNodes } from './node-read.js';
import { signedOf, whatIsOver, type SendStore } from './sends.js';
import type { Act, MayLeave } from './while-paused.js';

export interface WalletNodeSendDeps {
  /** Who has which wallet. A person can have two. */
  readonly walletOf: (userId: string, address: string) => Promise<EmbeddedWalletRow | null>;
  readonly nodes: () => WalletNodes;
  readonly post?: NodePost;
  readonly mayHandIn?: (userId: string, hash: string) => boolean;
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

/** The node for a network where a made wallet may send. */
export function nodeThatSends(nodes: () => WalletNodes, chainId: number): string {
  if (!madeWalletSendsOn(chainId))
    throw new EmbeddedWalletRefusedError(WALLET_SEND_REAL_NETWORK, 'This wallet sends on practice networks only. Nothing was sent.');
  const set = nodes();
  const url = set.kind === 'set' ? set.urls.get(chainId) : undefined;
  if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${chainId}. Nothing was sent.`);
  return url;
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

/** What stands under the signature: the count goes by that. */
function unsignedOf(signed: TransactionSerialized & Hex): Hex {
  const { chainId = 0, nonce, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas } = parseTransaction(signed);
  return serializeTransaction({ type: 'eip1559', chainId, nonce, to, value, data, gas, maxFeePerGas, maxPriorityFeePerGas });
}

/** By these a node says that the transaction itself can't be on its way. Every other answer says nothing about where it is. */
const NEVER_WENT = [InsufficientFundsError, IntrinsicGasTooHighError, IntrinsicGasTooLowError, TipAboveFeeCapError];
/** Nor by these, and with a higher fee the same thing goes. */
const OFFERS_TOO_LITTLE = [FeeCapTooLowError.nodeMessage, /underpriced/i];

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
    const url = nodeThatSends(nodes, chainId);
    if (!isTypeTwo(signed)) throw no('Only a transaction of type 2 is taken.');
    const by = await signerOf(signed, chainId);
    if ('wrong' in by) throw no(by.wrong);
    const wallet = await theirs(walletOf, userId, by.signer);
    const of = { wallet: wallet.address, chainId };
    const keeper = keeperOn(chainId);
    const { to, value = 0n, data = '0x', nonce = 0 } = parseTransaction(signed);
    const feeFor = to ? exitOf({ to, value, data }, { chainId, wallet: of.wallet, keeper })?.feeFor : null;
    const isStop = keeper !== null && value === 0n && to?.toLowerCase() === keeper.toLowerCase() && isUrgent(data);
    const one = signedOf(signed, chainId, isStop || (!!feeFor && (await isOwnKey(userId, chainId, feeFor).catch(() => false))));
    const { hash } = one;
    if (!one.urgent && !mayHandIn(userId, hash))
      throw new EmbeddedWalletRefusedError(
        WALLET_SEND_TOO_MANY,
        'So many were sent within an hour that this one has to wait. Nothing was sent.',
      );
    if (!wallet.test) await counted(userId, { chainId, unsigned: unsignedOf(signed) }, now());
    const ask = (method: string, params: unknown[]) => askNode(post, { url, chainId, method, params });
    const on = await ask('eth_chainId', []);
    if (typeof on.result !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(on.result) || Number(BigInt(on.result)) !== chainId)
      throw new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `The node for chain ${chainId} is on another one. Nothing was sent.`);
    // Only the transaction itself is an answer. Any other word for it could mean anything.
    const known = () =>
      ask('eth_getTransactionByHash', [hash]).then(
        ({ result }) =>
          typeof result === 'object' &&
          result !== null &&
          !Array.isArray(result) &&
          typeof result.hash === 'string' &&
          result.hash.toLowerCase() === hash,
        () => false,
      );
    const read = async (method: string, params: unknown[]) => (await ask(method, params)).result;
    const isThere = await known();
    if (!isThere) {
      await leaves(staysHere, userId, { is: 'transaction', chainId, from: of.wallet, to: to ?? one.to, value: toHex(value), data });
    }
    // Unread, none of them is over. One that nothing speaks against goes all the same.
    const over = one.urgent ? null : await whatIsOver(read, of, one, sends).catch(() => null);
    const verdict = await sends.handIn(of, id, one, over ?? (() => false));
    if (verdict === 'twin' && !over)
      throw new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `What waits on chain ${chainId} can’t be read. Nothing more was sent.`);
    if (verdict === 'twin')
      throw new EmbeddedWalletRefusedError(
        WALLET_SEND_TWICE,
        'The same thing can still go in under another number. This one doesn’t go in.',
      );
    if (verdict !== 'handed in') throw closedAlready();
    if (isThere || (await known())) return { hash };
    const answer = await ask('eth_sendRawTransaction', [signed]).catch(() => null);
    if (typeof answer?.result === 'string' && answer.result.toLowerCase() === hash) return { hash };
    if (await known()) return { hash };
    const said = answer?.error?.message;
    const little = said !== undefined && OFFERS_TOO_LITTLE.some((words) => words.test(said));
    if (little || (said !== undefined && NEVER_WENT.some(({ nodeMessage }) => nodeMessage.test(said)))) {
      await sends.neverWent(of, hash);
      if (little) throw new EmbeddedWalletRefusedError(WALLET_SEND_FEE, 'The network takes more for it by now.');
      throw new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, 'The network turned it down.');
    }
    throw new Error('whether the transaction went out is not known');
  };
}
