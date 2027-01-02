import { WALLET_NODE_NO_WALLET } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  WALLET_SEND_REAL_NETWORK,
  WALLET_KEY_SIGN_IN_AGAIN,
  WALLET_SEND_REFUSED,
  type ProtocolEmbeddedWalletMaySignInput,
} from '@intafaced/contracts/protocol-embedded-wallet-send';
import { randomUUID } from 'node:crypto';
import { hashMessage, hashTypedData, isHex, keccak256, toHex, type Address, type Hex, type TypedDataDefinition } from 'viem';
import { EmbeddedWalletRefusedError, type EmbeddedWalletRow, type EmbeddedWalletStore } from './embedded.js';
import { bornOut, exitOf, isExitTyped, unsignedCall, type ChainAsk } from './exits.js';
import { askNode, isPractice, nodePost } from './node-read.js';
import { heldByLock, holdsFee, leaves, nodeThatSends, type WalletNodeSendDeps } from './node-send.js';
import { maySpend, spendPaidSignature, wasCounted, type PaidSignatureDeps, type PaidSignatureSpent } from './paid-signatures.js';

export interface SignatureCounterDeps extends Pick<WalletNodeSendDeps, 'nodes' | 'post' | 'staysHere'> {
  readonly store: Pick<EmbeddedWalletStore, 'find'>;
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

/**
 * Whoever has such a signature hands it to that contract themselves, past our service and the lock on real money. An exchange that only reads what is signed
 * names no contract of its own: it says in its own words which of its networks it is for, and only the one for tests is free.
 */
function movesRealMoney({ primaryType, domain: { chainId, verifyingContract } = {}, message }: TypedDataDefinition): boolean {
  // External: Hyperliquid, as packages/venue-hyperliquid/src/signing.ts has it.
  if (primaryType.startsWith('HyperliquidTransaction:')) return message['hyperliquidChain'] !== 'Testnet';
  if (primaryType === 'Agent' && 'connectionId' in message) return message['source'] !== 'b';
  // External: EIP-3009. No coin reads anything else in these words than that one payment is never made.
  if (primaryType === 'CancelAuthorization') return false;
  const isContract = verifyingContract !== undefined && !/^0x0{40}$/.test(verifyingContract);
  return isContract && !isPractice(Number(chainId));
}

const transactionKey = (chainId: number, unsigned: Hex): string => `send:${chainId}:${keccak256(unsigned)}:`;

/** Counts signatures at the paid provider. Whether one is a way out is read in what is signed, and nowhere else. */
export function signatureCounter({
  store,
  nodes,
  post = nodePost,
  paid,
  staysHere,
  keeperOn = () => null,
  isOwnKey,
}: SignatureCounterDeps) {
  const paidWallet = async (userId: string): Promise<EmbeddedWalletRow> => {
    const wallet = await store.find(userId);
    if (!wallet || wallet.test)
      throw new EmbeddedWalletRefusedError(WALLET_NODE_NO_WALLET, 'This person has no made wallet that is paid for. Nothing was signed.');
    return wallet;
  };
  const isExit = (json: string, wallet: Address): boolean => {
    const { typed, digest } = typedOf(json);
    return isExitTyped(typed, { digest, wallet, keeperOn });
  };
  const transaction = async (
    userId: string,
    { chainId, unsigned: raw }: { chainId: number; unsigned: string },
    { now, isSigned }: { now: Date; isSigned: boolean },
  ): Promise<PaidSignatureSpent> => {
    const { url, lock } = nodeThatSends(nodes, chainId);
    const { address } = await paidWallet(userId);
    const unsigned = raw.toLowerCase();
    const call = unsignedCall(unsigned, chainId);
    if (!call || !isHex(unsigned)) throw unread();
    const starts = transactionKey(chainId, unsigned);
    const keeper = keeperOn(chainId);
    if (!isSigned) {
      holdsFee(unsigned, chainId);
      await heldByLock(lock, 'check', { chainId, wallet: address, keeper, ...call });
      await leaves(staysHere, userId, {
        is: 'transaction',
        chainId,
        from: address,
        to: call.to,
        value: toHex(call.value),
        data: call.data,
        nonce: call.nonce,
      });
    }
    if (isSigned && (await wasCounted(paid, { userId, address, starts }))) return { counted: false };
    const exit = exitOf(call, { chainId, wallet: address, keeper });
    const ask: ChainAsk = async (method, params) => (await askNode(post, { url, chainId, method, params })).result;
    return spendPaidSignature(paid, {
      userId,
      address,
      key: `${starts}${randomUUID()}`,
      now,
      isExit: async () =>
        exit !== null &&
        (await bornOut(exit, {
          wallet: address,
          nonce: call.nonce,
          ask,
          isOwnKey: async (key) => (await isOwnKey?.(userId, chainId, key)) === true,
        })),
    });
  };
  return {
    /**
     * Nothing for an account that is paused. Otherwise it counts one for good, before the provider is asked for it: whatever is lost after that, none is made
     * that isn't counted. Each time it is asked is one more, also for the same thing, because each is paid for.
     */
    async maySign(userId: string, input: ProtocolEmbeddedWalletMaySignInput, now: Date, sessionId?: string): Promise<PaidSignatureSpent> {
      if (input.what === 'transaction') return transaction(userId, input, { now, isSigned: false });
      const { address } = await paidWallet(userId);
      if (input.what === 'key') {
        // Only right after signing in, so the sign-in itself is asked, as it is where a ticket stands for it.
        const ticket = sessionId === undefined ? null : { at: now, sessionId };
        await leaves((who, act) => staysHere(who, act, ticket), userId, { is: 'key' });
        return { counted: false };
      }
      const at = { userId, address, now };
      if (input.what === 'message') {
        await leaves(staysHere, userId, { is: 'message', bytes: Buffer.byteLength(input.message) });
        return spendPaidSignature(paid, { ...at, key: `sign:${hashMessage(input.message)}:${randomUUID()}` });
      }
      const { typed, digest } = typedOf(input.json);
      if (movesRealMoney(typed) && !isExit(input.json, address))
        throw new EmbeddedWalletRefusedError(
          WALLET_SEND_REAL_NETWORK,
          'Where money is real, somebody could take money with that. Nothing was signed.',
        );
      await leaves(staysHere, userId, {
        is: 'typed',
        from: address,
        primaryType: typed.primaryType,
        types: { ...typed.types },
        domain: { ...typed.domain },
        message: typed.message,
      });
      return spendPaidSignature(paid, {
        ...at,
        key: `sign:${digest}:${randomUUID()}`,
        isExit: async () => isExit(input.json, address),
      });
    },
    /** Whether one more fits, for whoever prepares it: nothing is counted yet. `json`: exactly what will be signed, read as it will be read then. */
    mayPrepare: ({ json, ...at }: { userId: string; address: Address; json?: string | undefined; now: Date }): Promise<boolean> =>
      maySpend(paid, { ...at, isExit: () => json !== undefined && isExit(json, at.address) }),
    /** A signed one is about to go out. One that was never counted has to find room now, or it doesn't go. */
    async sent(userId: string, { chainId, unsigned }: { chainId: number; unsigned: Hex }, now: Date): Promise<void> {
      await transaction(userId, { chainId, unsigned }, { now, isSigned: true });
    },
  };
}
export type SignatureCounter = ReturnType<typeof signatureCounter>;
