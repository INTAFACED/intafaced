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
