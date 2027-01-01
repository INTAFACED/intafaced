/** What a made wallet needs to sign and send. A page loads it when somebody signs, and not before. */
import { z } from 'zod';
import { typedDataJson } from './protocol-embedded-wallet.js';

export const WALLET_SEND_REAL_NETWORK = 'wallet.send_real_network' as const;
export const WALLET_SEND_REFUSED = 'wallet.send_refused' as const;
export const WALLET_SEND_TOO_MANY = 'wallet.send_too_many' as const;
/** The network takes more for it by now than it offers. */
export const WALLET_SEND_FEE = 'wallet.send_fee' as const;
/** It was closed: somebody pressed again since, or was told that it isn't sent, or it came too late. */
export const WALLET_SEND_CLOSED = 'wallet.send_closed' as const;
/** The same thing was handed in under another number, and there it can still go in. */
export const WALLET_SEND_TWICE = 'wallet.send_twice' as const;
/** Its owner froze their account, or nobody could say whether they did. What only takes something away still goes. */
export const WALLET_SEND_FROZEN = 'wallet.send_frozen' as const;
export const WALLET_SEND_FREEZE_UNREAD = 'wallet.send_freeze_unread' as const;
/** Payments are stopped for everybody. What stays their own still goes. */
export const WALLET_SEND_STOPPED = 'wallet.send_stopped' as const;
/** Its owner stopped payments, or it is more than their limit for a day lets go now, or nobody could say either. */
export const WALLET_SEND_OFF = 'wallet.send_off' as const;
export const WALLET_SEND_OVER_DAY = 'wallet.send_over_day' as const;
export const WALLET_SEND_LIMIT_UNREAD = 'wallet.send_limit_unread' as const;

/** Its key goes out only right after signing in. */
export const WALLET_KEY_SIGN_IN_AGAIN = 'wallet.key_sign_in_again' as const;

const sendChainId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const transactionHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
const typeTwo = z
  .string()
  .max(17_000)
  .regex(/^0x02(?:[0-9a-fA-F]{2})+$/);
/**
 * One of the month's paid signatures is used for exactly this. What is signed comes whole, so our service reads in it whether it only takes something away,
 * and nobody has to say so.
 */
export const protocolEmbeddedWalletMaySignInputSchema = z.discriminatedUnion('what', [
  z.object({ what: z.literal('transaction'), chainId: sendChainId, unsigned: typeTwo }).strict(),
  z.object({ what: z.literal('typed data'), json: typedDataJson }).strict(),
  z.object({ what: z.literal('message'), message: z.string().max(10_000) }).strict(),
  /** Its key is taken out, or another passkey opens it from now on. Nothing is counted for that. */
  z.object({ what: z.literal('key') }).strict(),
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

/** Before the passkey is asked. Every other press of that number is closed by it. One that is closed itself stays closed. */
export const protocolEmbeddedWalletOpenInputSchema = z.object({ ...press, call: transactionHash, from: nonce }).strict();
/**
 * A call as large as a read may be, and its other fields and signature beside it. It goes in only while its press is open. A stop or a sign of life for
 * protected money needs none, and takes the place of whatever has its number.
 */
export const protocolEmbeddedWalletSendInputSchema = z.object({ id: press.id, chainId: sendChainId, signed: typeTwo }).strict();
export const protocolEmbeddedWalletSendOutputSchema = z.object({ hash: transactionHash });
/**
 * This press, and every other one that means the same, doesn't go in any more, also when it was never opened. `isOut`: one of them did before, so nobody
 * may be told that nothing was sent. `call` null, when nobody could read what it does: only this press is closed, and `isOut` is about all of that number.
 */
export const protocolEmbeddedWalletCloseInputSchema = z.object({ ...press, call: transactionHash.nullable() }).strict();
export const protocolEmbeddedWalletCloseOutputSchema = z.object({ isOut: z.boolean() });
/**
 * What the network lost of this wallet goes in once more, exactly as it was signed. Which of it, our service sees itself, and nothing from before a freeze.
 * `wentIn` says how many. No answer changes nothing.
 */
export const protocolEmbeddedWalletAgainInputSchema = z.object({ chainId: sendChainId, wallet: walletAddress }).strict();
export const protocolEmbeddedWalletAgainOutputSchema = z.object({ wentIn: z.number().int().min(0) });
