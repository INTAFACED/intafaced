/** What a made wallet needs to sign and send. A page loads it when somebody signs, and not before. */
import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config/test-networks';
import { z } from 'zod';
import { typedDataJson } from './protocol-embedded-wallet.js';

/** Whether a made wallet may send there. For now only where money is worth nothing, by the list that keeps the whole beta off every real network. */
export const madeWalletSendsOn = (chainId: number): boolean => BETA_TESTNET_CHAIN_IDS.has(chainId);

export const WALLET_SEND_REAL_NETWORK = 'wallet.send_real_network' as const;
export const WALLET_SEND_REFUSED = 'wallet.send_refused' as const;
export const WALLET_SEND_TOO_MANY = 'wallet.send_too_many' as const;
/** The network takes more for it by now than it offers. */
export const WALLET_SEND_FEE = 'wallet.send_fee' as const;
/** It was closed: somebody pressed again since, or was told that it isn't sent, or it came too late. */
export const WALLET_SEND_CLOSED = 'wallet.send_closed' as const;

const sendChainId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const transactionHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const typeTwo = z
  .string()
  .max(17_000)
  .regex(/^0x02(?:[0-9a-fA-F]{2})+$/);
/**
 * One of the month's paid signatures is used for exactly this. What is signed comes whole, so our service reads in it whether it only takes something away,
 * and nobody has to say so. Of a plain message only its hash comes: it never does that.
 */
export const protocolEmbeddedWalletMaySignInputSchema = z.discriminatedUnion('what', [
  z.object({ what: z.literal('transaction'), chainId: sendChainId, unsigned: typeTwo }).strict(),
  z.object({ what: z.literal('typed data'), json: typedDataJson }).strict(),
  z.object({ what: z.literal('message'), hash: z.string().regex(/^0x[0-9a-f]{64}$/) }).strict(),
]);
export type ProtocolEmbeddedWalletMaySignInput = z.infer<typeof protocolEmbeddedWalletMaySignInputSchema>;
export const protocolEmbeddedWalletMaySignOutputSchema = z.object({
  counted: z.boolean(),
  /** Their own share has no room any more, this was a way out, and so many more of these are kept for them this month. */
  exitsLeft: z.number().int().min(0).optional(),
});
const walletAddress = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const nonce = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** One press, by the id its page gave it. Whoever is signed in has to own `wallet`: another tab may have signed somebody else in. */
const press = { id: z.uuid(), chainId: sendChainId, wallet: walletAddress, nonce };

/** What our service handed in for a wallet from the number `from` on, newest first and never cut. Only it hands anything in. */
export const protocolEmbeddedWalletHandedInInputSchema = z.object({ chainId: sendChainId, wallet: walletAddress, from: nonce }).strict();
const amount = z.string().regex(/^\d{1,78}$/);
export const protocolEmbeddedWalletHandedInOutputSchema = z.object({
  handedIn: z.array(
    z.object({
      hash: transactionHash,
      nonce: z.number().int().min(0),
      /** The hash of `callWords`. */
      call: transactionHash,
      to: walletAddress,
      maxFeePerGas: amount,
      maxPriorityFeePerGas: amount,
      /** So long ago, by our service's clock: a page's own may be wrong. */
      agoMs: z.number().int().min(0),
    }),
  ),
});
export type ProtocolEmbeddedWalletHandedIn = z.infer<typeof protocolEmbeddedWalletHandedInOutputSchema>['handedIn'][number];

/** Before the passkey is asked. Every other press of that number is closed by it. */
export const protocolEmbeddedWalletOpenInputSchema = z.object({ ...press, call: transactionHash, from: nonce }).strict();
/** A call as large as a read may be, and its other fields and signature beside it. It goes in only while its press is open. */
export const protocolEmbeddedWalletSendInputSchema = z.object({ id: press.id, chainId: sendChainId, signed: typeTwo }).strict();
export const protocolEmbeddedWalletSendOutputSchema = z.object({ hash: transactionHash });
/**
 * This press, and every other one that means the same, doesn't go in any more. `call` null: everything with that number. `isOut`: one of them did before,
 * so nobody may be told that nothing was sent.
 */
export const protocolEmbeddedWalletCloseInputSchema = z.object({ ...press, call: transactionHash.nullable() }).strict();
export const protocolEmbeddedWalletCloseOutputSchema = z.object({ isOut: z.boolean() });
