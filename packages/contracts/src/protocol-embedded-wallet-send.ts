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
/** How far the closing of a person's sends has got. Nothing was closed yet: 0. */
const closings = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** A call as large as a read may be, and its other fields and signature beside it. */
export const protocolEmbeddedWalletSendInputSchema = z
  .object({
    chainId: sendChainId,
    signed: typeTwo,
    /** `closed` as this press heard it at its start. Whatever was closed after that isn't handed in any more. */
    closed: closings,
  })
  .strict();
export const protocolEmbeddedWalletSendOutputSchema = z.object({ hash: transactionHash });

const amount = z.string().regex(/^\d{1,78}$/);
/** So many of the last ones it tells. */
export const HANDED_IN_TOLD = 20;
/** What our service handed in for this person's wallet, newest first. Only it hands anything in, so whatever isn't here, and isn't older, never left. */
export const protocolEmbeddedWalletHandedInInputSchema = z.object({ chainId: sendChainId }).strict();
export const protocolEmbeddedWalletHandedInOutputSchema = z.object({
  /** The one that is paid for, which is the only one that hands anything in here. */
  wallet: z.string().nullable(),
  closed: closings,
  handedIn: z.array(
    z.object({
      hash: transactionHash,
      nonce: z.number().int().min(0),
      /** The hash of `callWords`. */
      call: transactionHash,
      to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
      maxFeePerGas: amount,
      maxPriorityFeePerGas: amount,
      /** So long ago, by our service's clock: a page's own may be wrong. */
      agoMs: z.number().int().min(0),
    }),
  ),
});
/**
 * Before somebody hears that nothing was sent, that has to stay true: when it isn't among what was handed in, it is closed in the same step, and a request
 * for it that is still on its way is turned away. Whoever presses again after that may send it. `call` null: everything with that number.
 */
export const protocolEmbeddedWalletCloseInputSchema = z
  .object({ chainId: sendChainId, nonce: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), call: transactionHash.nullable() })
  .strict();
export type ProtocolEmbeddedWalletHandedInOutput = z.infer<typeof protocolEmbeddedWalletHandedInOutputSchema>;
export type ProtocolEmbeddedWalletHandedIn = ProtocolEmbeddedWalletHandedInOutput['handedIn'][number];
