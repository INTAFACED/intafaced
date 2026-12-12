import { z } from 'zod';

export const PROTOCOL_EMBEDDED_WALLET_CONTRACT_VERSION = 1 as const;

export const PROTOCOL_EMBEDDED_WALLET_REFUSALS = [
  'wallet.embedded_provider_unset',
  'wallet.embedded_provider_unwired',
  'wallet.embedded_provider_down',
  'wallet.embedded_wallet_mismatch',
  'wallet.paid_signatures_spent',
  'wallet.paid_signature_ceiling_unset',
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
});
export type ProtocolEmbeddedWalletRecord = z.infer<typeof protocolEmbeddedWalletRecordSchema>;

export const GAS_SPONSOR_UNSET = 'wallet.gas_sponsor_unset' as const;

export const protocolEmbeddedWalletStatusOutputSchema = z.object({
  provider: protocolEmbeddedWalletProviderSchema.nullable(),
  wallet: protocolEmbeddedWalletRecordSchema.nullable(),
  gasSponsor: z.object({ set: z.literal(false), code: z.literal(GAS_SPONSOR_UNSET) }),
  backedUpAt: z.string().optional(),
});
export type ProtocolEmbeddedWalletStatus = z.infer<typeof protocolEmbeddedWalletStatusOutputSchema>;

export const protocolEmbeddedWalletCreateInputSchema = z.object({ passkey: embeddedWalletPasskeySchema });
export const protocolEmbeddedWalletCreateOutputSchema = z.object({
  wallet: protocolEmbeddedWalletRecordSchema,
  created: z.boolean(),
});

export const protocolEmbeddedWalletBackedUpOutputSchema = z.object({ backedUpAt: z.string().nullable() });

export const embeddedWalletKey = (personId: string) => `wallet:embedded:${personId}`;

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
