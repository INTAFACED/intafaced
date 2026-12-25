import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { bankSpaceSchema } from './bank-spaces-list.js';

export const limitField = z.number().int().min(1).max(100).optional();

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amount must be an unsigned decimal string (max 18dp)');

export const destinationViewOutput = z.object({
  destinationId: z.string(),
  label: z.string().nullable(),
  kind: z.enum(['crypto', 'bank']),
  ref: z.string(),
  refMasked: z.string(),
  assetId: assetIdSchema.nullable(),
  network: z.string().nullable(),
  tag: z.string().nullable(),
  origin: z.enum(['legacy', 'customer']),
  state: z.enum(['pending', 'cooling', 'active', 'blocked', 'archived']),
  addedAt: z.string(),
  coolingOffEndsAt: z.string().nullable(),
  coolingBlocker: z.literal('bank.offramp_cooling_unset').nullable(),
  lookalikeConfirmedAt: z.string().nullable(),
  ownership: z
    .object({
      state: z.enum(['none', 'pending', 'verified', 'expired']),
      verifiedAt: z.string().nullable(),
      validUntil: z.string().nullable(),
      offerExpiresAt: z.string().nullable(),
    })
    .strict(),
  approvedAt: z.string().nullable(),
  approvedBy: z.enum(['link', 'device']).nullable(),
  approvalLinkExpiresAt: z.string().nullable(),
});

export const ONRAMP_METHODS = ['card', 'bank_transfer', 'pay_by_bank', 'wallet_pay'] as const;

export const rail = z.enum(['rail.bank', 'rail.card']);

export const onramp = z.object({
  onrampId: z.string(),
  quoteId: z.string(),
  method: z.enum(ONRAMP_METHODS),
  assetId: assetIdSchema,
  amount: z.string(),
  payAmount: z.string(),
  fee: z.string(),
  payCurrency: z.string(),
  status: z.literal('pending_payment'),
  partnerRail: z.string(),
  hostedUrl: z.string().nullable(),
  bankInstructions: z.object({ reference: z.string(), accountName: z.string(), accountRef: z.string() }).nullable(),
});

export const request = z.object({
  requestId: z.string(),
  assetId: assetIdSchema,
  amount: z.string(),
  method: z.enum(ONRAMP_METHODS),
  country: z.string(),
  rail,
  status: z.enum(['opening', 'refused', 'opened', 'pending', 'credited', 'returned', 'delivered']),
  refusalCode: z.string().nullable(),
  onramp: onramp.nullable(),
  createdAt: z.string(),
  openedAt: z.string().nullable(),
  pendingAt: z.string().nullable(),
  creditedAt: z.string().nullable(),
  creditedAmount: z.string().nullable(),
  creditedBy: z.enum(['ledger', 'partner']).nullable(),
  returnedAt: z.string().nullable(),
  walletAddress: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  deliveryTx: z.string().nullable(),
});

export const hold = z.object({
  id: z.string(),
  assetId: assetIdSchema,
  amount: z.string(),
  paidBy: z.enum(['card', 'bank_pull']),
  releaseAt: z.string(),
});

export const pot = z.object({ id: z.string(), name: z.string(), assetId: assetIdSchema });

export const card = z.object({
  cardId: z.string(),
  panTail: z.string(),
  status: z.enum(['active', 'frozen', 'closed']),
  frozenBy: z.enum(['owner', 'holder', 'operator']).nullable(),
});

export const person = z.object({ userId: z.string(), handle: z.string().nullable() });

export const SHARED_POT_ROLES = ['contributor', 'viewer'] as const;

export const role = z.enum(SHARED_POT_ROLES);

export const member = person.extend({ role, joinedAt: z.string() });

export const invite = z.object({
  inviteId: z.string(),
  spaceId: z.string(),
  role,
  createdAt: z.string(),
  expiresAt: z.string(),
  expired: z.boolean(),
});

export const SHARED_POT_ACTIVITY_KINDS = [
  'invited',
  'cancelled',
  'joined',
  'declined',
  'left',
  'removed',
  'card_linked',
  'card_unlinked',
  'card_frozen',
  'card_unfrozen',
] as const;

export const REGISTRY_ASSET_KINDS = ['crypto', 'fiat', 'native', 'commodity'] as const;

export const ASSET_ACTIONS = ['deposit', 'withdraw', 'trade', 'transfer'] as const;

export const ASSET_STATES = ['active', 'halted', 'retired'] as const;

export const spaceOutput = bankSpaceSchema;

export const potStateOutput = spaceOutput.pick({ id: true, goalTarget: true, lockedUntil: true, unlocksAt: true, unlockRequestedAt: true });

export const cardOutput = z.object({
  id: z.string(),
  assetId: assetIdSchema,
  settlementAssetId: z.string(),
  issuer: z.string(),
  simulated: z.boolean(),
  panTail: z.string(),
  status: z.enum(['active', 'inactive', 'frozen', 'closed']),
  cashbackBps: z.number().int(),
  perAuthorizationLimit: amountString,
  dailyLimit: amountString.nullable(),
  monthlyLimit: amountString.nullable(),
  cashLimit: amountString.nullable(),
  online: z.boolean(),
  contactless: z.boolean(),
  atm: z.boolean(),
  abroad: z.boolean(),
  cardType: z.enum(['virtual', 'physical']),
  shippingAddress: z
    .object({
      name: z.string(),
      line1: z.string(),
      line2: z.string().nullable(),
      city: z.string(),
      region: z.string().nullable(),
      postalCode: z.string(),
      country: z.string(),
    })
    .nullable(),
  usesAllowed: z.number().int().nullable(),
  designId: z.string().nullable(),
  deliverySpeed: z.string().nullable(),
  replacesCardId: z.string().nullable(),
  replacedByCardId: z.string().nullable(),
});

export const PERSONAL_PROFILE = 'personal';

export const BUSINESS_PROFILE = /^business:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export const profileField = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => value === PERSONAL_PROFILE || BUSINESS_PROFILE.test(value), 'Expected "personal" or "business:<account id>"')
  .optional();

export const forProfile = z.object({ profile: profileField }).strict();

export const currency = z.object({ assetId: assetIdSchema, spaceId: z.string(), balance: z.string() });

export const assetId = z.string().trim().min(1).max(16);

export const amount = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,18})?$/)
  .refine((value) => /[1-9]/.test(value), 'The amount must be above zero');

export const country = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/);

export const quote = z.object({
  quoteId: z.string(),
  assetId: assetIdSchema,
  amount: z.string(),
  method: z.enum(ONRAMP_METHODS),
  country: z.string(),
  payAmount: z.string(),
  fee: z.string(),
  rate: z.string(),
  payCurrency: z.string(),
  expiresAt: z.string(),
  deliveryEstimate: z.string().nullable(),
  simulated: z.literal(true),
});

export const asset = z.string().regex(/^[A-Z0-9]{2,16}$/);

export const wallet = z.string().regex(/^0x[0-9a-f]{40}$/, 'a lower-case EVM address');

export const stepUpApprovalField = z.string().min(1).max(128).optional();
