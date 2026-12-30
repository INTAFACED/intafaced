import {
  madeWalletSendsOn,
  WALLET_NODE_DOWN,
  WALLET_NODE_NO_WALLET,
  WALLET_NODE_UNSET,
  WALLET_SEND_REAL_NETWORK,
  WALLET_SEND_REFUSED,
  WALLET_SEND_TOO_MANY,
} from '@intafaced/contracts/protocol-embedded-wallet';
import {
  FeeCapTooLowError,
  InsufficientFundsError,
  IntrinsicGasTooHighError,
  IntrinsicGasTooLowError,
  isAddressEqual,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  TipAboveFeeCapError,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { handInLimit } from '../keeper/hand-in.js';
import { EmbeddedWalletRefusedError, type EmbeddedWalletRow, type EmbeddedWalletStore } from './embedded.js';
import { askNode, nodePost, type NodePost, type WalletNodes } from './node-read.js';

export interface WalletNodeSendDeps {
  readonly store: Pick<EmbeddedWalletStore, 'find'>;
  readonly nodes: () => WalletNodes;
  readonly post?: NodePost;
  readonly mayHandIn?: (userId: string, hash: string) => boolean;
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

/** By these a node says that the transaction itself can't be on its way. Every other answer says nothing about where it is. */
const NEVER_WENT = [InsufficientFundsError, FeeCapTooLowError, IntrinsicGasTooHighError, IntrinsicGasTooLowError, TipAboveFeeCapError];

/**
 * Hands a signed transaction to our node. The same one twice goes in once, and both times this says so. While nobody can say whether it went, it throws
 * without a code. What it throws never carries the transaction, so no log does.
 */
export function walletNodeSender({ store, nodes, post = nodePost, mayHandIn = handInLimit() }: WalletNodeSendDeps) {
  return async (userId: string, { chainId, signed }: { chainId: number; signed: string }): Promise<{ hash: Hex }> => {
    const { wallet, url } = await walletThatSends({ store, nodes }, userId, chainId);
    if (!isTypeTwo(signed)) throw no('Only a transaction of type 2 is taken.');
    const wrong = await wrongWith(signed, chainId, wallet.address);
    if (wrong) throw no(wrong);
    const hash = keccak256(signed);
    if (!mayHandIn(userId, hash))
      throw new EmbeddedWalletRefusedError(
        WALLET_SEND_TOO_MANY,
        'So many were sent within an hour that this one has to wait. Nothing was sent.',
      );
    const ask = (method: string, params: unknown[]) => askNode(post, { url, chainId, method, params });
    const on = await ask('eth_chainId', []);
    if (typeof on.result !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(on.result) || Number(BigInt(on.result)) !== chainId)
      throw new EmbeddedWalletRefusedError(WALLET_NODE_DOWN, `The node for chain ${chainId} is on another one. Nothing was sent.`);
    const known = () =>
      ask('eth_getTransactionByHash', [hash]).then(
        ({ result }) => result !== null,
        () => false,
      );
    if (await known()) return { hash };
    const answer = await ask('eth_sendRawTransaction', [signed]).catch(() => null);
    if (typeof answer?.result === 'string' && answer.result.toLowerCase() === hash) return { hash };
    if (await known()) return { hash };
    const said = answer?.error?.message;
    if (said !== undefined && NEVER_WENT.some(({ nodeMessage }) => nodeMessage.test(said))) throw no('The network turned it down.');
    throw new Error('whether the transaction went out is not known');
  };
}
