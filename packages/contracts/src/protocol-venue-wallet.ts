import { z } from 'zod';

export const PROTOCOL_VENUE_WALLET_CONTRACT_VERSION = 1 as const;

export const PROTOCOL_VENUE_WALLET_REFUSALS = [
  'protocol.wallet_session_unset',
  'protocol.wallet_session_origin_unlisted',
  'protocol.venue_connection_ttl_unset',
  'protocol.wallet_sanctions_unset',
  'protocol.wallet_sanctioned',
  'protocol.wallet_challenge_invalid',
  'protocol.wallet_signature_not_owner',
  'protocol.venue_challenge_used',
  'protocol.venue_connection_none',
  'protocol.venue_connection_expired',
] as const;
export type ProtocolVenueWalletRefusal = (typeof PROTOCOL_VENUE_WALLET_REFUSALS)[number];

export const VENUE_WALLET_ACTIONS = ['deposit', 'withdraw'] as const;
export type VenueWalletAction = (typeof VENUE_WALLET_ACTIONS)[number];

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);

export const protocolVenueWalletChallengeInputSchema = z.object({ address, origin: z.string().max(200) });
export const protocolVenueWalletChallengeOutputSchema = z.object({
  message: z.string(),
  challenge: z.string(),
  expiresAt: z.string(),
});
export const protocolVenueWalletOpenInputSchema = z.object({ challenge: z.string().max(4000), signature: z.string().max(400) });

export const protocolVenueWalletConnectionSchema = z.object({
  address: z.string(),
  chainId: z.number().int(),
  connectedAt: z.string(),
  expiresAt: z.string(),
  status: z.enum(['live', 'expired', 'blocked']),
  holdsKey: z.literal(false),
});
export const protocolVenueWalletMadeSchema = z.object({
  address: z.string(),
  status: z.enum(['live', 'expired', 'disconnected', 'blocked']),
});
export const protocolVenueWalletStatusOutputSchema = z.object({
  connections: z.array(protocolVenueWalletConnectionSchema),
  made: protocolVenueWalletMadeSchema.nullable().default(null),
});
export const protocolVenueWalletAddressInputSchema = z.object({ address });
export const protocolVenueWalletDisconnectedOutputSchema = z.object({ address: z.string(), disconnected: z.literal(true) });
export const protocolVenueWalletAuthorizeInputSchema = z.object({ address, action: z.enum(VENUE_WALLET_ACTIONS) });
export const protocolVenueWalletAuthorizedOutputSchema = z.object({
  address: z.string(),
  action: z.enum(VENUE_WALLET_ACTIONS),
  live: z.literal(true),
  expiresAt: z.string(),
});

export const protocolVenueWalletCheckInputSchema = z.object({
  userId: z.string().uuid(),
  address,
});
export const protocolVenueWalletCheckOutputSchema = z.object({
  address: z.string(),
  live: z.literal(true),
  expiresAt: z.string().nullable(),
});

export const protocolVenueWalletScreenInputSchema = z.object({ address });
export const protocolVenueWalletScreenOutputSchema = z.object({
  address: z.string(),
  clear: z.literal(true),
});

/**
 * Every wallet a person has with us, for the look before their account closes. `made` is the one that was made for them here: `keptAt` says
 * when they took a second way into it, and null means that only this account opens it. `test` holds play money only.
 */
export const protocolVenueWalletsOfInputSchema = z.object({ userId: z.string().uuid() });
export const protocolVenueWalletsOfOutputSchema = z.object({
  made: z.object({ address, test: z.boolean(), keptAt: z.iso.datetime().nullable() }).nullable(),
  connected: z.array(address),
});

export type ProtocolVenueWalletConnection = z.infer<typeof protocolVenueWalletConnectionSchema>;
export type ProtocolVenueWalletMade = z.infer<typeof protocolVenueWalletMadeSchema>;
