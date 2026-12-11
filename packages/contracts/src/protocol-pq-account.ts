import { z } from 'zod';
import { protocolTypedDataSchema } from './protocol-swap.js';

/**
 * Wire types for the person's post-quantum account (J-wallet-27): svc-protocol's `pqAccount.*`, signed in.
 *
 * The account is a contract that is the person's alone. It is made from two post-quantum public keys, each derived on the
 * person's device from one of their passkeys on the separate signing page. Only the public keys travel here.
 */
const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
/** An SLH-DSA-SHA2-128s public key. */
const publicKey = z.string().regex(/^0x[0-9a-f]{64}$/);
const deadline = z.string().regex(/^[1-9][0-9]{0,15}$/);

export const protocolPqAccountSchema = z.object({ address, mainKey: publicKey, backupKey: publicKey });
export type ProtocolPqAccount = z.infer<typeof protocolPqAccountSchema>;

export const protocolPqAccountStatusOutputSchema = z.object({
  /** False while the owner's settings are blank or the chain is a mainnet: turning it on refuses by name. */
  available: z.boolean(),
  /** The account as the chain reports it; null until the person turns it on. */
  account: protocolPqAccountSchema.nullable(),
});

const keys = { mainKey: publicKey, backupKey: publicKey };
export const protocolPqAccountPrepareInputSchema = z.object(keys).strict();
/** What the person's own wallet signs: both keys and when the signature expires (chain seconds). */
export const protocolPqAccountPrepareOutputSchema = z.object({ typedData: protocolTypedDataSchema, deadline });

export const protocolPqAccountTurnOnInputSchema = z
  .object({ ...keys, deadline, signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) })
  .strict();

/** svc-trade's question: the post-quantum account this wallet owns, so a send goes only to the person's own (J-wallet-27 #3). */
export const protocolPqAccountOfInputSchema = z.object({ owner: address }).strict();
/** The account's address as the chain reports it; null when the wallet has none, or the account is not set up here. */
export const protocolPqAccountOfOutputSchema = z.object({ owner: address, account: address.nullable() });

/**
 * Approving a trading key for the account (J-wallet-27 #4): the key's ADDRESS only (the key itself stays on the person's
 * device) and when its approval ends, in milliseconds since 1970 as the venue reads it.
 */
export const protocolPqTradingKeyPrepareInputSchema = z.object({ key: address, validUntil: z.string().regex(/^[1-9][0-9]{12}$/) }).strict();
/**
 * Everything the post-quantum signature covers, for the signing page to show and to recompute `digest` from before it
 * signs: the key, its name on the venue (which carries its expiry), this chain, the account, the account's next nonce
 * and the signature's deadline (chain seconds).
 */
export const protocolPqTradingKeyPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  key: address,
  name: z.string().min(1).max(64),
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
/** An SLH-DSA-SHA2-128s signature: 7,856 bytes. */
export const PQ_SIGNATURE_BYTES = 7856;
export const protocolPqTradingKeyApproveInputSchema = z
  .object({
    key: address,
    name: z.string().min(1).max(64),
    deadline,
    /** Which of the account's two passkeys signed. */
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
/** The key the account approved, as the chain reports it; the venue's own list says whether it is live there. */
export const protocolPqTradingKeyApproveOutputSchema = z.object({ account: address, key: address, name: z.string(), nonce: z.string() });

/** Chain seconds since 1970, as a whole number. */
const chainSeconds = z.string().regex(/^(0|[1-9][0-9]{0,15})$/);

/**
 * The account's withdrawal addresses (J-wallet-27 #5), as the chain reports them: the only places money ever leaves to.
 * Each becomes usable at `usableAt` (chain seconds), `delaySeconds` after it was added; until then it can be cancelled.
 */
/** USDC as a decimal string, to the venue's 8 decimals: what a withdrawal sends, and the day's limit. */
const usdc = z.string().regex(/^(0|[1-9][0-9]{0,10})(\.[0-9]{1,8})?$/);

export const protocolPqWithdrawalAddressesSchema = z.object({
  account: address,
  /** How long a new address waits on this account: 48 hours on any network a person uses; less only on a TEST chain. */
  delaySeconds: chainSeconds,
  addresses: z.array(z.object({ address, usableAt: chainSeconds })),
  /** The most USDC that may leave the account in one UTC day (chain time), the account's own, fixed when it was made. */
  dayLimit: usdc,
  /** What may still leave today. */
  leftToday: usdc,
  /**
   * What the account's HyperEVM side holds (J-wallet-27 #9), as the chain reports the venue's USDC token there: money the
   * person moved out of the venue account, which leaves only to a waited address within the same day's limit.
   */
  evmBalance: usdc,
});
export type ProtocolPqWithdrawalAddresses = z.infer<typeof protocolPqWithdrawalAddressesSchema>;

/** Add an address to the list, or cancel one on it. */
const withdrawalAddressAction = z.enum(['add', 'cancel']);
export const protocolPqWithdrawalAddressPrepareInputSchema = z.object({ action: withdrawalAddressAction, to: address }).strict();
/**
 * Everything the post-quantum signature covers, for the signing page to show and to recompute `digest` from before it
 * signs: the action, the address, this chain, the account, the account's next nonce and the signature's deadline (chain
 * seconds); and the account's wait, for the page to say when a new address becomes usable.
 */
export const protocolPqWithdrawalAddressPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  action: withdrawalAddressAction,
  to: address,
  delaySeconds: chainSeconds,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqWithdrawalAddressSendInputSchema = z
  .object({
    action: withdrawalAddressAction,
    to: address,
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();

/**
 * Where a withdrawal leaves from: the account's venue account (J-wallet-27 #6), or its HyperEVM side (#9). Each is its own
 * signed action on the account, under the same waited addresses and the same day's limit.
 */
const withdrawFrom = z.enum(['venue', 'evm']);
/** A withdrawal of the venue's USDC to one of the person's withdrawal addresses (J-wallet-27 #6, #9). */
export const protocolPqWithdrawPrepareInputSchema = z.object({ to: address, amount: usdc, from: withdrawFrom.default('venue') }).strict();
/**
 * Everything the post-quantum signature covers, for the signing page to show and to recompute `digest` from before it
 * signs: the address, the amount (and the same in the venue's 8-decimal wei, which is what is signed), this chain, the
 * account, its next nonce and the signature's deadline; and what is left of the day's limit, shown.
 */
export const protocolPqWithdrawPrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  from: withdrawFrom,
  to: address,
  amount: usdc,
  amountWei: z.string().regex(/^[1-9][0-9]{0,19}$/),
  leftToday: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqWithdrawSendInputSchema = z
  .object({
    to: address,
    amount: usdc,
    from: withdrawFrom.default('venue'),
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
/**
 * What the chain reports of the withdrawal: the account's own Withdrawn event, in this transaction, at this block's time.
 * The venue takes or refuses the send after that block; only the venue's record says it went.
 */
export const protocolPqWithdrawSendOutputSchema = z.object({
  account: address,
  from: withdrawFrom,
  to: address,
  amount: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  txHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  sentAt: chainSeconds,
});
export type ProtocolPqWithdrawSend = z.infer<typeof protocolPqWithdrawSendOutputSchema>;

/**
 * Moving the venue's USDC from the account's venue account to its own HyperEVM side (J-wallet-27 #9): a spot send to the
 * USDC system address, which the venue credits to the account's own address on the HyperEVM. The money stays the person's.
 */
export const protocolPqEvmMovePrepareInputSchema = z.object({ amount: usdc }).strict();
/**
 * Everything the post-quantum signature covers, for the signing page to show and to recompute `digest` from before it
 * signs: the amount (and the same in the venue's 8-decimal wei, which is what is signed), this chain, the account, its
 * next nonce and the signature's deadline.
 */
export const protocolPqEvmMovePrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  amount: usdc,
  amountWei: z.string().regex(/^[1-9][0-9]{0,19}$/),
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqEvmMoveSendInputSchema = z
  .object({
    amount: usdc,
    deadline,
    by: z.enum(['main', 'backup']),
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
/**
 * What the chain reports of the move: the account's own MovedToEvm event, in this transaction, at this block's time. The
 * venue takes or refuses the send after that block; its record, and the HyperEVM side's balance, say it went.
 */
export const protocolPqEvmMoveSendOutputSchema = z.object({
  account: address,
  amount: usdc,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  txHash: z.string().regex(/^0x[0-9a-f]{64}$/),
  sentAt: chainSeconds,
});
export type ProtocolPqEvmMoveSend = z.infer<typeof protocolPqEvmMoveSendOutputSchema>;

/** One of the account's two passkeys: the first, or the backup. */
const passkey = z.enum(['main', 'backup']);
/**
 * Removing one of the account's two passkeys (J-wallet-27 #8), signed by the other one: a lost device's passkey is taken off
 * by the passkey still in the person's hand. A removed key's signature counts for nothing from then on.
 */
export const protocolPqPasskeyRemovePrepareInputSchema = z.object({ remove: passkey }).strict();
/**
 * Everything the post-quantum signature covers, for the signing page to show and to recompute `digest` from before it
 * signs: which passkey is removed and its public key, this chain, the account, the account's next nonce and the
 * signature's deadline (chain seconds). The other passkey signs it.
 */
export const protocolPqPasskeyRemovePrepareOutputSchema = z.object({
  account: address,
  chainId: z.number().int().positive(),
  remove: passkey,
  key: publicKey,
  nonce: z.string().regex(/^(0|[1-9][0-9]{0,30})$/),
  deadline,
  digest: z.string().regex(/^0x[0-9a-f]{64}$/),
});
export const protocolPqPasskeyRemoveSendInputSchema = z
  .object({
    remove: passkey,
    deadline,
    /** The passkey that signed: always the other one; the account checks it as such. */
    by: passkey,
    signature: z.string().regex(new RegExp(`^0x[0-9a-f]{${PQ_SIGNATURE_BYTES * 2}}$`)),
  })
  .strict();
