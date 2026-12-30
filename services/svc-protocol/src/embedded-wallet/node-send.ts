import { WALLET_NODE_DOWN, WALLET_NODE_NO_WALLET, WALLET_NODE_UNSET } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  madeWalletSendsOn,
  WALLET_SEND_FEE,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import {
  FeeCapTooLowError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  isAddressEqual,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  TipAboveFeeCapError,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { handInLimit } from '../keeper/hand-in.js';
import { EmbeddedWalletRefusedError, type EmbeddedWalletRow, type EmbeddedWalletStore } from './embedded.js';
import { handedInOf, type HandedInStore } from './handed-in.js';
import type { SignatureCounter } from './may-sign.js';
import { askNode, nodePost, type NodePost, type WalletNodes } from './node-read.js';

export interface WalletNodeSendDeps {
  readonly store: Pick<EmbeddedWalletStore, 'find'>;
  readonly nodes: () => WalletNodes;
  readonly post?: NodePost;
  readonly mayHandIn?: (userId: string, hash: string) => boolean;
  readonly handedIn: HandedInStore;
  /** Every signature is paid for. Throws when this one had no room. */
  readonly counted: SignatureCounter['sent'];
  readonly now?: () => Date;
}

const no = (why: string) => new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, `${why} Nothing was sent.`);

/** The wallet of this person that signs at the paid provider, and the node for a network where it may send. */
export async function walletThatSends(
  { store, nodes }: Pick<WalletNodeSendDeps, 'store' | 'nodes'>,
  userId: string,
  chainId: number,
): Promise<{ wallet: EmbeddedWalletRow; url: string }> {
  if (!madeWalletSendsOn(chainId))
    throw new EmbeddedWalletRefusedError(WALLET_SEND_REAL_NETWORK, 'This wallet sends on practice networks only. Nothing was sent.');
  const set = nodes();
  const url = set.kind === 'set' ? set.urls.get(chainId) : undefined;
  if (!url) throw new EmbeddedWalletRefusedError(WALLET_NODE_UNSET, `No node is set for chain ${chainId}. Nothing was sent.`);
  const wallet = await store.find(userId);
  if (!wallet || wallet.test)
    throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet that sends here. Nothing was sent.');
  return { wallet, url };
}

const isTypeTwo = (raw: string): raw is TransactionSerialized & Hex => /^0x02(?:[0-9a-fA-F]{2})+$/.test(raw);

/** Null when it may go on, else what is wrong with it. We are no open relay: it is for this network, and this person's own wallet really signed it. */
async function wrongWith(raw: TransactionSerialized & Hex, chainId: number, wallet: Address): Promise<string | null> {
  try {
    const tx = parseTransaction(raw);
    if (tx.chainId !== chainId) return 'It is for another network.';
    if (!tx.to) return 'It goes to nobody.';
    if ('accessList' in tx && tx.accessList?.length) return 'It has an access list.';
    if (!isAddressEqual(await recoverTransactionAddress({ serializedTransaction: raw }), wallet)) return 'Another wallet signed it.';
    return null;
  } catch {
    return 'It can’t be read, or nobody signed it.';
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
 * Hands a signed transaction to our node. The same one twice goes in once, and both times this says so. It is noted before the node gets it, so whoever
 * lost the answer finds it. While nobody can say whether it went, it throws without a code. What it throws never carries the transaction, so no log does.
 */
export function walletNodeSender(deps: WalletNodeSendDeps) {
  const { store, nodes, post = nodePost, mayHandIn = handInLimit(), handedIn, counted, now = () => new Date() } = deps;
  return async (
    userId: string,
    { chainId, signed, closed }: { chainId: number; signed: string; closed: number },
  ): Promise<{ hash: Hex }> => {
    const { wallet, url } = await walletThatSends({ store, nodes }, userId, chainId);
    if (!isTypeTwo(signed)) throw no('Only a transaction of type 2 is taken.');
    const wrong = await wrongWith(signed, chainId, wallet.address);
    if (wrong) throw no(wrong);
    const at = now();
    const one = handedInOf(signed, chainId, at);
    const { hash } = one;
    if (!mayHandIn(userId, hash))
      throw new EmbeddedWalletRefusedError(
        WALLET_SEND_TOO_MANY,
        'So many were sent within an hour that this one has to wait. Nothing was sent.',
      );
    await counted(userId, { chainId, unsigned: unsignedOf(signed) }, at);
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
    const noted = await handedIn.note(userId, one, closed);
    if (noted === 'closed') throw no('It comes from before somebody was told that it isn’t sent.');
    if (await known()) return { hash };
    const answer = await ask('eth_sendRawTransaction', [signed]).catch(() => null);
    if (typeof answer?.result === 'string' && answer.result.toLowerCase() === hash) return { hash };
    if (await known()) return { hash };
    const said = answer?.error?.message;
    const little = said !== undefined && OFFERS_TOO_LITTLE.some((words) => words.test(said));
    if (little || (said !== undefined && NEVER_WENT.some(({ nodeMessage }) => nodeMessage.test(said)))) {
      // An earlier try of the very same one may have gone in, so only the first leaves no trace.
      if (noted === 'first') await handedIn.forget(userId, chainId, hash);
      if (little) throw new EmbeddedWalletRefusedError(WALLET_SEND_FEE, 'The network takes more for it by now. Nothing was sent.');
      throw no('The network turned it down.');
    }
    throw new Error('whether the transaction went out is not known');
  };
}
