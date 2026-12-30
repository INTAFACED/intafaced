import {
  WALLET_NODE_NO_WALLET,
  WALLET_SEND_REFUSED,
  type ProtocolEmbeddedWalletMaySignInput,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { hashTypedData, isAddressEqual, isHex, keccak256, recoverAddress, type Address, type Hex, type TypedDataDefinition } from 'viem';
import { EmbeddedWalletRefusedError, type EmbeddedWalletRow } from './embedded.js';
import { bornOut, exitOf, isExitTyped, unsignedCall, type ChainAsk } from './exits.js';
import { askNode, nodePost } from './node-read.js';
import { walletThatSends, type WalletNodeSendDeps } from './node-send.js';
import { signatureMade, spendPaidSignature, type PaidSignatureDeps, type PaidSignatureSpent } from './paid-signatures.js';

export interface SignatureCounterDeps extends Pick<WalletNodeSendDeps, 'store' | 'nodes' | 'post'> {
  readonly paid: PaidSignatureDeps;
  readonly keeperOn?: ((chainId: number) => Address | null) | undefined;
  readonly isOwnKey?: ((userId: string, chainId: number, key: Address) => Promise<boolean>) | undefined;
}

const unread = () => new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, 'What should be signed can’t be read. Nothing was signed.');

function typedOf(json: string): { typed: TypedDataDefinition; digest: Hex } {
  try {
    const typed: TypedDataDefinition = JSON.parse(json);
    return { typed, digest: hashTypedData(typed) };
  } catch {
    throw unread();
  }
}

const transactionKey = (chainId: number, unsigned: Hex): string => `send:${chainId}:${keccak256(unsigned)}`;

/** Counts signatures at the paid provider. Whether one is a way out is read in what is signed, and nowhere else. */
export function signatureCounter({ store, nodes, post = nodePost, paid, keeperOn = () => null, isOwnKey }: SignatureCounterDeps) {
  const paidWallet = async (userId: string): Promise<EmbeddedWalletRow> => {
    const wallet = await store.find(userId);
    if (!wallet || wallet.test)
      throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet that is paid for. Nothing was signed.');
    return wallet;
  };
  /** `hold`: it isn't signed yet. */
  const transaction = async (
    userId: string,
    { chainId, unsigned: raw }: { chainId: number; unsigned: string },
    { now, hold }: { now: Date; hold: boolean },
  ) => {
    const { wallet, url } = await walletThatSends({ store, nodes }, userId, chainId);
    const unsigned = raw.toLowerCase();
    const call = unsignedCall(unsigned, chainId);
    if (!call || !isHex(unsigned)) throw unread();
    const exit = exitOf(call, { chainId, wallet: wallet.address, keeper: keeperOn(chainId) });
    const ask: ChainAsk = async (method, params) => (await askNode(post, { url, chainId, method, params })).result;
    return spendPaidSignature(paid, {
      userId,
      address: wallet.address,
      key: transactionKey(chainId, unsigned),
      now,
      hold,
      isExit: async () =>
        exit !== null &&
        (await bornOut(exit, {
          wallet: wallet.address,
          nonce: call.nonce,
          ask,
          isOwnKey: async (key) => (await isOwnKey?.(userId, chainId, key)) === true,
        })),
    });
  };
  return {
    /** Keeps a place for exactly this. Whoever then turns their passkey away has used nothing. */
    async maySign(userId: string, input: ProtocolEmbeddedWalletMaySignInput, now: Date): Promise<PaidSignatureSpent> {
      if (input.what === 'transaction') return transaction(userId, input, { now, hold: true });
      const { address } = await paidWallet(userId);
      const at = { userId, address, now, hold: true };
      if (input.what === 'message') return spendPaidSignature(paid, { ...at, key: `sign:${input.hash}`, isExit: async () => false });
      const { typed, digest } = typedOf(input.json);
      return spendPaidSignature(paid, {
        ...at,
        key: `sign:${digest}`,
        isExit: async () => isExitTyped(typed, { digest, wallet: address, keeperOn }),
      });
    },
    /** Something other than a transaction was signed. By its signature that is certain, and the signature is kept nowhere. */
    async signed(userId: string, { hash, signature }: { hash: string; signature: string }): Promise<{ counted: boolean }> {
      const { address } = await paidWallet(userId);
      const signer = isHex(hash) && isHex(signature) ? await recoverAddress({ hash, signature }).catch(() => null) : null;
      if (!signer || !isAddressEqual(signer, address))
        throw new EmbeddedWalletRefusedError(WALLET_SEND_REFUSED, 'Another wallet signed this. Nothing was counted.');
      return { counted: await signatureMade(paid, userId, `sign:${hash}`) };
    },
    /** A signed one is about to go out. One that nobody asked for has to find room now, or it doesn't. */
    async sent(userId: string, { chainId, unsigned }: { chainId: number; unsigned: Hex }, now: Date): Promise<void> {
      if (!(await signatureMade(paid, userId, transactionKey(chainId, unsigned))))
        await transaction(userId, { chainId, unsigned }, { now, hold: false });
    },
  };
}
export type SignatureCounter = ReturnType<typeof signatureCounter>;
