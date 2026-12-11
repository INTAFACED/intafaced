import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';

const rampBase = z.object({
  id: z.string(),
  assetId: z.string(),
  amount: money,
  kind: z.enum(['crypto', 'fiat']),
  rail: z.string(),
  simulated: z.boolean(),
  status: z.string(),
  createdAt: z.string(),
});
export const onrampSchema = rampBase.extend({ railRef: z.string(), ledgerTxId: z.string().nullable() });
export const offrampSchema = rampBase.extend({
  destinationRef: z.string(),
  clientRef: z.string(),
  holdLedgerTxId: z.string().nullable(),
  settleLedgerTxId: z.string().nullable(),
});

const destinationSchema = z.object({
  destinationId: z.string(),
  label: z.string().nullable(),
  kind: z.enum(['crypto', 'bank']),
  ref: z.string(),
  addedAt: z.string(),
  coolingOffEndsAt: z.string().nullable(),
  coolingBlocker: z.literal('bank.offramp_cooling_unset').nullable(),
  assetId: z.string().nullable().optional(),
  network: z.string().nullable().optional(),
  tag: z.string().nullable().optional(),
  state: z.enum(['pending', 'cooling', 'active', 'blocked', 'archived']).optional(),
  origin: z.enum(['legacy', 'customer']).optional(),
  lookalikeConfirmedAt: z.string().nullable().optional(),
  ownership: z
    .object({
      state: z.enum(['none', 'pending', 'verified', 'expired']),
      verifiedAt: z.string().nullable(),
      validUntil: z.string().nullable(),
      offerExpiresAt: z.string().nullable(),
    })
    .optional(),
  approvedAt: z.string().nullable().optional(),
  approvedBy: z.enum(['link', 'device']).nullable().optional(),
  approvalLinkExpiresAt: z.string().nullable().optional(),
});
export type Destination = z.infer<typeof destinationSchema>;
const withdrawAssetSchema = z.object({
  assetId: z.string(),
  precision: z.number().int(),
  networks: z.array(z.object({ networkId: z.string(), label: z.string() })),
  defaultNetworkId: z.string().nullable(),
});
export type WithdrawAsset = z.infer<typeof withdrawAssetSchema>;
const destinationReadinessSchema = z.object({
  destinationId: z.string(),
  state: z.enum(['ready', 'locked', 'blocked', 'approval_pending', 'cooling_unset', 'cooling']),
  coolingOffEndsAt: z.string().nullable(),
  lockUnlocksAt: z.string().nullable(),
  approvalLinkExpiresAt: z.string().nullable().optional(),
});
export type DestinationReadiness = z.infer<typeof destinationReadinessSchema>;
const destinationCheckSchema = z.object({
  address: z.enum(['ok', 'invalid', 'checksum_mismatch']),
  lookalike: z.object({ destinationId: z.string(), label: z.string().nullable(), refMasked: z.string() }).nullable(),
  fraudListed: z.boolean().optional(),
});
export type DestinationCheck = z.infer<typeof destinationCheckSchema>;

