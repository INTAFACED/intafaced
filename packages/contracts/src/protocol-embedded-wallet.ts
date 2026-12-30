import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config/test-networks';
import { z } from 'zod';

export const PROTOCOL_EMBEDDED_WALLET_CONTRACT_VERSION = 1 as const;

export const PROTOCOL_EMBEDDED_WALLET_REFUSALS = [
  'wallet.embedded_provider_unset',
  'wallet.embedded_provider_unwired',
  'wallet.embedded_provider_down',
  'wallet.embedded_wallet_mismatch',
  'wallet.paid_signatures_spent',
  'wallet.paid_signature_ceiling_unset',
  'wallet.node_unset',
  'wallet.node_no_wallet',
  'wallet.node_down',
  'wallet.send_real_network',
  'wallet.send_refused',
  'wallet.send_too_many',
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
  holdsKey: z.literal(false),
  /** What the owner's page shows the TEST provider instead of a passkey. Only beside `noPasskey`. */
  signerTicket: z.string().max(300).optional(),
});
export type ProtocolEmbeddedWalletRecord = z.infer<typeof protocolEmbeddedWalletRecordSchema>;

export const GAS_SPONSOR_UNSET = 'wallet.gas_sponsor_unset' as const;

export const protocolEmbeddedWalletStatusOutputSchema = z.object({
  provider: protocolEmbeddedWalletProviderSchema.nullable(),
  wallet: protocolEmbeddedWalletRecordSchema.nullable(),
  gasSponsor: z.object({ set: z.literal(false), code: z.literal(GAS_SPONSOR_UNSET) }),
  backedUpAt: z.string().optional(),
  /** Only on the beta: their wallet opens with its passkey alone, and one that opens with their sign-in can be made beside it if they ask. */
  second: z.literal('offered').optional(),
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

export const protocolEmbeddedWalletBackedUpOutputSchema = z.object({ backedUpAt: z.string().nullable() });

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
export const protocolEmbeddedWalletSpendInputSchema = z.object({
  userId: z.string().uuid(),
  address: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  actionKey: z.string().min(1).max(300),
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

export const protocolEmbeddedWalletReadInputSchema = z
  .object({
    chainId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    method: z.enum(EMBEDDED_WALLET_NODE_READ_METHODS),
    params: z.array(z.union([nodeWord, z.boolean(), nodeCallSchema])).max(3),
  })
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

/** Whether a made wallet may send there. For now only where money is worth nothing, by the list that keeps the whole beta off every real network. */
export const madeWalletSendsOn = (chainId: number): boolean => BETA_TESTNET_CHAIN_IDS.has(chainId);

export const WALLET_SEND_REAL_NETWORK = 'wallet.send_real_network' as const;
export const WALLET_SEND_REFUSED = 'wallet.send_refused' as const;
export const WALLET_SEND_TOO_MANY = 'wallet.send_too_many' as const;

const sendChainId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const transactionHash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
/** Asked before the passkey: one signature at the paid provider is counted, for exactly this transaction. */
export const protocolEmbeddedWalletMaySignInputSchema = z.object({ chainId: sendChainId, unsigned: transactionHash }).strict();
/** A call as large as a read may be, and its other fields and signature beside it. */
export const protocolEmbeddedWalletSendInputSchema = z
  .object({
    chainId: sendChainId,
    signed: z
      .string()
      .max(17_000)
      .regex(/^0x02(?:[0-9a-fA-F]{2})+$/),
  })
  .strict();
export const protocolEmbeddedWalletSendOutputSchema = z.object({ hash: transactionHash });
