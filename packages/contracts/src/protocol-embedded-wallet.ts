import { z } from 'zod';

export const PROTOCOL_EMBEDDED_WALLET_CONTRACT_VERSION = 1 as const;

export const PROTOCOL_EMBEDDED_WALLET_REFUSALS = [
  'wallet.embedded_provider_unset',
  'wallet.embedded_provider_unwired',
  'wallet.embedded_provider_down',
  'wallet.embedded_wallet_mismatch',
  'wallet.paid_signatures_spent',
  'wallet.paid_signatures_gone',
  'wallet.paid_signature_ceiling_unset',
  'wallet.node_unset',
  'wallet.node_no_wallet',
  'wallet.node_down',
  'wallet.send_real_network',
  'wallet.send_refused',
  'wallet.send_too_many',
  'wallet.send_closed',
  'wallet.send_fee',
  'wallet.send_twice',
  'wallet.send_frozen',
  'wallet.send_freeze_unread',
  'wallet.send_off',
  'wallet.send_over_day',
  'wallet.send_limit_unread',
  'wallet.key_sign_in_again',
] as const;
export type ProtocolEmbeddedWalletRefusal = (typeof PROTOCOL_EMBEDDED_WALLET_REFUSALS)[number];

export const EMBEDDED_WALLET_PROVIDER_IDS = ['test', 'privy', 'turnkey'] as const;
export type EmbeddedWalletProviderId = (typeof EMBEDDED_WALLET_PROVIDER_IDS)[number];

const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/);

export const embeddedWalletPasskeySchema = z.object({
  credentialId: base64url.max(1400),
  publicKey: base64url.max(400),
  algorithm: z.literal(-7),
  registration: z
    .object({
      challenge: base64url.max(200),
      clientDataJson: base64url.max(4000),
      attestationObject: base64url.max(8000),
      transports: z.array(z.enum(['ble', 'internal', 'nfc', 'usb', 'hybrid', 'smart-card'])).max(6),
    })
    .optional(),
});
export type EmbeddedWalletPasskey = z.infer<typeof embeddedWalletPasskeySchema>;

export const protocolEmbeddedWalletProviderSchema = z.object({
  id: z.enum(EMBEDDED_WALLET_PROVIDER_IDS),
  displayName: z.string(),
  test: z.boolean(),
  capabilities: z.object({ export: z.boolean(), recovery: z.boolean() }),
  /** Only the beta's TEST provider says so: it makes a wallet, and signs for its owner, without a passkey. */
  noPasskey: z.literal(true).optional(),
});
export type ProtocolEmbeddedWalletProvider = z.infer<typeof protocolEmbeddedWalletProviderSchema>;

export const protocolEmbeddedWalletRecordSchema = z.object({
  address: z.string(),
  providerWalletId: z.string(),
  provider: z.enum(EMBEDDED_WALLET_PROVIDER_IDS),
  idempotencyKey: z.string(),
  createdAt: z.string(),
  test: z.boolean(),
  /** The passkey that opens it, by its public id, so a device that has several offers only this one. Left out: nobody noted it. */
  credentialId: base64url.max(1400).optional(),
  holdsKey: z.literal(false),
});
export type ProtocolEmbeddedWalletRecord = z.infer<typeof protocolEmbeddedWalletRecordSchema>;

export const GAS_SPONSOR_UNSET = 'wallet.gas_sponsor_unset' as const;

export const protocolEmbeddedWalletStatusOutputSchema = z.object({
  provider: protocolEmbeddedWalletProviderSchema.nullable(),
  wallet: protocolEmbeddedWalletRecordSchema.nullable(),
  gasSponsor: z.object({ set: z.literal(false), code: z.literal(GAS_SPONSOR_UNSET) }),
  backedUpAt: z.string().optional(),
  /** Networks where money is real and this wallet may send, behind the lock on real money. Left out: none. */
  sendsOn: z.array(z.number().int().positive()).optional(),
  /** What would open it after this device is lost, as far as we know. We hold none of it. Left out: it opens without a passkey. */
  ways: z
    .object({
      /** Its key was taken out. */
      key: z.boolean(),
      /** A mailed code lets them back in after a wait. */
      mail: z.boolean(),
      /** `synced`: whoever keeps that passkey has a copy of it beside this device. Null: nobody said. */
      passkeys: z.array(z.object({ credentialId: base64url.max(1400), synced: z.boolean().nullable() })),
    })
    .optional(),
  /** Only on the beta: their wallet opens with its passkey alone, and one that opens with their sign-in can be made beside it if they ask. */
  second: z.literal('offered').optional(),
  /** Only where signatures are paid for: how many more this wallet may make this month, how many are kept beside them to end things, and when all are back. */
  signatures: z.object({ left: z.number().int().min(0), exits: z.number().int().min(0), again: z.string().datetime() }).optional(),
  /** The wallet they had before they asked for a second one. It is still theirs, and still opens only with its passkey. */
  first: z.object({ provider: protocolEmbeddedWalletProviderSchema, wallet: protocolEmbeddedWalletRecordSchema }).optional(),
});
export type ProtocolEmbeddedWalletStatus = z.infer<typeof protocolEmbeddedWalletStatusOutputSchema>;

export const protocolEmbeddedWalletCreateInputSchema = z.object({
  passkey: embeddedWalletPasskeySchema.optional(),
  /** They ask for one beside the wallet they have, where its status offers a second. */
  second: z.literal(true).optional(),
});
export const protocolEmbeddedWalletCreateOutputSchema = z.object({
  wallet: protocolEmbeddedWalletRecordSchema,
  created: z.boolean(),
});

/** What they have beside it now. Left out: a page from before we asked. */
export const protocolEmbeddedWalletBackedUpInputSchema = z
  .discriminatedUnion('with', [
    z.object({ with: z.literal('key') }).strict(),
    z.object({ with: z.literal('passkey'), credentialId: base64url.max(1400), synced: z.boolean().nullable() }).strict(),
    /** A mailed code let this one in, and the ones before it were taken away. */
    z.object({ with: z.literal('new passkey'), credentialId: base64url.max(1400), synced: z.boolean().nullable() }).strict(),
    z.object({ with: z.literal('mail'), on: z.boolean() }).strict(),
  ])
  .optional();
export type ProtocolEmbeddedWalletBackedUp = NonNullable<z.infer<typeof protocolEmbeddedWalletBackedUpInputSchema>>;
export const protocolEmbeddedWalletBackedUpOutputSchema = z.object({ backedUpAt: z.string().nullable() });

export const EMBEDDED_WALLET_ACTS = ['sign', 'signtyped', 'signtx', 'export', 'recovery'] as const;
export type EmbeddedWalletAct = (typeof EMBEDDED_WALLET_ACTS)[number];
/** A ticket is for one act alone: `hash` is the SHA-256 of `JSON.stringify([act, payload ?? null])`, exactly as the provider gets it. */
export const protocolEmbeddedWalletTicketInputSchema = z.object({
  act: z.enum(EMBEDDED_WALLET_ACTS),
  hash: base64url.length(43),
});
export type ProtocolEmbeddedWalletTicketInput = z.infer<typeof protocolEmbeddedWalletTicketInputSchema>;
/** Null: this person has no wallet that takes one, or its provider doesn't answer. */
export const protocolEmbeddedWalletTicketOutputSchema = z.object({ ticket: z.string().max(400).nullable() });

export const embeddedWalletKey = (personId: string) => `wallet:embedded:${personId}`;

export const TEST_GIFT_STATES = ['queued', 'sent', 'accepted', 'failed'] as const;
export type TestGiftState = (typeof TEST_GIFT_STATES)[number];
export const protocolTestGiftSchema = z.object({
  state: z.enum(TEST_GIFT_STATES),
  retrying: z.boolean(),
  at: z.string().datetime(),
});
export type ProtocolTestGift = z.infer<typeof protocolTestGiftSchema>;
export const protocolTestGiftStatusOutputSchema = z.object({ gift: protocolTestGiftSchema.nullable() });

export const EMBEDDED_PROVIDER_OUTCOMES = ['signed', 'quota', 'refused', 'down'] as const;
export type EmbeddedProviderOutcome = (typeof EMBEDDED_PROVIDER_OUTCOMES)[number];

export const protocolEmbeddedWalletOutcomeInputSchema = z.object({
  userId: z.string().uuid(),
  outcome: z.enum(EMBEDDED_PROVIDER_OUTCOMES),
  status: z.number().int().min(100).max(599).nullable(),
});
/** What an exchange or a payment by name has a person sign, as JSON. Room for calling off more orders at once than anybody has open. */
export const typedDataJson = z.string().min(2).max(200_000);
export const protocolEmbeddedWalletSpendInputSchema = z.object({
  userId: z.string().uuid(),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  actionKey: z.string().min(1).max(300),
  /** Exactly what will be signed. When a person's share is used up, only what it says can show that this takes something away. */
  json: typedDataJson.optional(),
});
export const protocolEmbeddedWalletSpendOutputSchema = z.object({
  counted: z.boolean(),
});
export const protocolEmbeddedWalletOutcomeOutputSchema = z.object({
  recorded: z.boolean(),
});

export const WALLET_NODE_UNSET = 'wallet.node_unset' as const;
export const WALLET_NODE_DOWN = 'wallet.node_down' as const;
export const WALLET_NODE_NO_WALLET = 'wallet.node_no_wallet' as const;

export const EMBEDDED_WALLET_NODE_READ_METHODS = [
  'eth_chainId',
  'eth_blockNumber',
  'eth_getBlockByNumber',
  'eth_getBalance',
  'eth_call',
  'eth_getTransactionReceipt',
  'eth_getTransactionByHash',
  'eth_getTransactionCount',
  'eth_estimateGas',
  'eth_gasPrice',
  'eth_maxPriorityFeePerGas',
] as const;
export type EmbeddedWalletNodeReadMethod = (typeof EMBEDDED_WALLET_NODE_READ_METHODS)[number];

const nodeWord = z.string().max(200);
const nodeCallSchema = z
  .object({
    from: nodeWord.optional(),
    to: nodeWord,
    data: z.string().max(16_384).optional(),
    value: nodeWord.optional(),
    gas: nodeWord.optional(),
  })
  .strict();

/** External: EIP-1898: one block by its hash, where a height could be another one by now. */
const nodeBlockSchema = z.object({ blockHash: nodeWord }).strict();

const nodeChainId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nodeAsk = {
  method: z.enum(EMBEDDED_WALLET_NODE_READ_METHODS),
  params: z.array(z.union([nodeWord, z.boolean(), nodeCallSchema, nodeBlockSchema])).max(3),
};
export const protocolEmbeddedWalletReadInputSchema = z.object({ chainId: nodeChainId, ...nodeAsk }).strict();
/** So many reads travel in one question: more than a wallet has coins in the app, and still an address that every server takes. */
export const EMBEDDED_WALLET_READS_AT_ONCE = 16;
export const protocolEmbeddedWalletReadAllInputSchema = z
  .object({ chainId: nodeChainId, reads: z.array(z.object(nodeAsk).strict()).min(1).max(EMBEDDED_WALLET_READS_AT_ONCE) })
  .strict();
/** Amounts are strings at every node. Some put a plain number beside them, as Anvil does with a receipt's time, and that is no reason to lose the receipt. */
export type NodeJson = string | number | boolean | null | NodeJson[] | { [key: string]: NodeJson };
const nodeJsonSchema: z.ZodType<NodeJson> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(nodeJsonSchema), z.record(z.string(), nodeJsonSchema)]),
);

export const protocolEmbeddedWalletReadOutputSchema = z.object({
  chainId: z.number().int().positive(),
  result: nodeJsonSchema,
  error: z.object({ code: z.number().int(), message: z.string().max(500) }).nullable(),
});

/** One answer for each read, in the order they were asked. Null: the node didn't answer that one, which says nothing about the others. */
export const protocolEmbeddedWalletReadAllOutputSchema = z.object({
  chainId: z.number().int().positive(),
  answers: z.array(protocolEmbeddedWalletReadOutputSchema.omit({ chainId: true }).nullable()).max(EMBEDDED_WALLET_READS_AT_ONCE),
});

/** The same words for the same thing asked for, whatever number and fee it goes out with. Our service and the page both keep only a hash of them. */
export const callWords = ({ chainId, to, value, data }: { chainId: number; to: string; value: bigint; data: string }): string =>
  `${chainId}:${to}:${value}:${data}`.toLowerCase();
