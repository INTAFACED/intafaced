import { z } from 'zod';

export const VENUE_UNSET = 'protocol.venue_unset' as const;
export const VENUE_INSUFFICIENT_FREE = 'protocol.venue_insufficient_free' as const;
export const VENUE_BAD_AMOUNT = 'protocol.venue_bad_amount' as const;

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex = z.string().regex(/^0x([0-9a-fA-F]{2})*$/);
const decimal = z.string().regex(/^(0|[1-9][0-9]*)(\.[0-9]+)?$/);
const amount = z
  .string()
  .trim()
  .regex(/^(0|[1-9][0-9]*)(\.[0-9]{1,18})?$/, 'an amount is a decimal number with at most 18 decimal places');

export const protocolVenueSideSchema = z.enum(['base', 'quote']);
export type ProtocolVenueSide = z.infer<typeof protocolVenueSideSchema>;

const token = z.object({ address, symbol: z.string().nullable(), decimals: z.number().int().min(0).max(36) }).strict();

export const protocolVenueAssetSchema = z
  .object({ side: protocolVenueSideSchema, token, total: decimal, reserved: decimal, free: decimal })
  .strict();
export type ProtocolVenueAsset = z.infer<typeof protocolVenueAssetSchema>;

export const protocolVenueBalancesInputSchema = z.object({ account: address }).strict();

export const protocolVenueBalancesOutputSchema = z
  .object({
    venue: address,
    chainId: z.number().int().positive(),
    account: address,
    blockNumber: z.string().regex(/^(0|[1-9][0-9]*)$/),
    assets: z.array(protocolVenueAssetSchema).length(2),
  })
  .strict();
export type ProtocolVenueBalances = z.infer<typeof protocolVenueBalancesOutputSchema>;

export const protocolVenueBuildInputSchema = z.object({ account: address, side: protocolVenueSideSchema, amount }).strict();
export type ProtocolVenueBuildInput = z.infer<typeof protocolVenueBuildInputSchema>;

const unsignedCall = z.object({ to: address, data: hex, value: z.string(), summary: z.string() }).strict();

export const protocolVenueBuildOutputSchema = z
  .object({
    kind: z.enum(['deposit', 'withdraw']),
    venue: address,
    chainId: z.number().int().positive(),
    account: address,
    side: protocolVenueSideSchema,
    token,
    amount: decimal,
    free: decimal,
    blockNumber: z.string().regex(/^(0|[1-9][0-9]*)$/),
    calls: z.array(unsignedCall).min(1),
  })
  .strict();
export type ProtocolVenueBuild = z.infer<typeof protocolVenueBuildOutputSchema>;

export const ASSET_LINK_NOT_TOKEN = 'protocol.asset_link_not_token' as const;

export const protocolAssetLinkReviewInputSchema = z.object({ token: address }).strict();
export type ProtocolAssetLinkReviewInput = z.infer<typeof protocolAssetLinkReviewInputSchema>;

export const protocolAssetLinkReviewOutputSchema = z
  .object({
    venue: address,
    chainId: z.number().int().positive(),
    blockNumber: z.string().regex(/^(0|[1-9][0-9]*)$/),
    token,
    verdict: z.enum(['linked', 'not_linked']),
    side: protocolVenueSideSchema.nullable(),
    venueAssets: z.array(z.object({ side: protocolVenueSideSchema, token }).strict()).length(2),
    reason: z.string(),
  })
  .strict();
export type ProtocolAssetLinkReview = z.infer<typeof protocolAssetLinkReviewOutputSchema>;

export const protocolVenueReadCallSchema = z
  .object({
    name: z.string(),
    signature: z.string(),
    description: z.string(),
    example: z.string(),
  })
  .strict();
export type ProtocolVenueReadCall = z.infer<typeof protocolVenueReadCallSchema>;

export const protocolVenueReadsOutputSchema = z
  .object({
    venue: address,
    chainId: z.number().int().positive(),
    calls: z.array(protocolVenueReadCallSchema).min(1),
  })
  .strict();
export type ProtocolVenueReads = z.infer<typeof protocolVenueReadsOutputSchema>;
