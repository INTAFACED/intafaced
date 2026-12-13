import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { unsignedAmountSchema } from './wire-amount.js';

const decimal = unsignedAmountSchema;

export const BANK_SUPPORTED_ASSET_ACTIONS = ['deposit', 'withdraw', 'trade', 'transfer'] as const;
export const BANK_SUPPORTED_ASSET_STATES = ['active', 'halted', 'retired'] as const;

export const bankSupportedAssetSchema = z.object({
  assetId: assetIdSchema.regex(/^[A-Z0-9]{1,16}$/),
  kind: z.enum(['crypto', 'fiat', 'native', 'commodity']),
  precision: z.number().int().min(0).max(18),
  networks: z.array(
    z.object({
      networkId: z.string().min(1),
      label: z.string().min(1),
      contract: z.string().min(1).nullable().default(null),
      links: z.array(z.object({ label: z.string().min(1), url: z.string().regex(/^https:\/\//) })).default([]),
    }),
  ),
  defaultNetworkId: z.string().min(1).nullable(),
  allowedActions: z.array(z.enum(BANK_SUPPORTED_ASSET_ACTIONS)),
  state: z.enum(BANK_SUPPORTED_ASSET_STATES),
});

export const bankSupportedAssetsSchema = z.object({ assets: z.array(bankSupportedAssetSchema) });

export const bankUnnamedBalancesSchema = z.array(z.object({ assetId: assetIdSchema, balance: decimal }));

export const bankTransferReplySchema = z.object({
  ledgerTxId: z.string().min(1).nullable(),
  partnerMove: z
    .object({ id: z.string().min(1), label: z.string().min(1), movedAt: z.string().optional() })
    .nullable()
    .optional(),
  amount: decimal,
  note: z.string().nullable().optional(),
  reference: z.string().nullable().optional(),
});

const iso = z.string();

export const bankAccountOnboardingSchema = z.object({
  label: z.string(),
  steps: z.array(z.object({ id: z.string(), title: z.string(), status: z.enum(['done', 'open']), doneWith: z.string().nullable() })),
  requirements: z.array(z.string()),
  ownerRequirements: z.union([
    z.object({ state: z.literal('published'), requirements: z.array(z.string()) }),
    z.object({ state: z.literal('unset'), code: z.string() }),
  ]),
  identityCase: z.object({ tier: z.string(), accepted: z.boolean() }),
  complete: z.boolean(),
  openRequests: z.number(),
  openReviews: z.number(),
});

export const bankAccountRequestSchema = z.object({
  id: z.string(),
  title: z.string(),
  detail: z.string(),
  openedAt: iso,
  dueAt: iso,
  status: z.enum(['open', 'under_review']),
  answeredAt: iso.nullable(),
  file: z.object({ name: z.string(), type: z.string(), size: z.number(), sha256: z.string() }).nullable(),
  label: z.string(),
});

export const bankAccountRequestsSchema = z.object({
  requests: z.array(bankAccountRequestSchema),
  upload: z.union([
    z.object({ state: z.literal('published'), allowedTypes: z.array(z.string()), maxBytes: z.number() }),
    z.object({ state: z.literal('unset'), code: z.string() }),
  ]),
});

export const bankAccountReviewSchema = z.object({
  id: z.string(),
  title: z.string(),
  dueAt: iso,
  missedEffect: z.string(),
  status: z.enum(['open', 'answered']),
  answeredAt: iso.nullable(),
  label: z.string(),
});

export const bankAccountReviewsSchema = z.object({ reviews: z.array(bankAccountReviewSchema) });

export const bankAccountClosureRowSchema = z.object({
  id: z.string(),
  state: z.enum(['pending', 'closed', 'reopened']),
  requestedAt: iso,
  balances: z.array(z.object({ assetId: assetIdSchema, spaceId: z.string().nullable(), amount: z.string() })),
  destination: z.object({ name: z.string(), accountRef: z.string() }).nullable(),
  payoutMoveIds: z.array(z.string()),
  paidOutAt: iso.nullable(),
  closedAt: iso.nullable(),
  reopenedAt: iso.nullable(),
  label: z.string(),
});

export const bankAccountClosureSchema = z.object({
  state: z.enum(['open', 'pending', 'closed']),
  closures: z.array(bankAccountClosureRowSchema),
  reopenWindow: z.union([
    z.object({ state: z.literal('published'), days: z.number(), until: iso.nullable() }),
    z.object({ state: z.literal('unset'), code: z.string() }),
  ]),
});

export const bankAccountDataRowSchema = z.object({
  id: z.string(),
  kind: z.enum(['access', 'portability']),
  requestedAt: iso,
  status: z.literal('received'),
  partnerRef: z.string(),
  label: z.string(),
});

export const bankAccountDataSchema = z.object({ requests: z.array(bankAccountDataRowSchema) });
