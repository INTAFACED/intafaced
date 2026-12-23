import { z } from 'zod';
import type { ServiceName } from './service-keys.js';
export const PAY_CUSTODY_DEPOSIT_RECORDS_PATH = '/internal/custody-deposits/records' as const;

export const PAY_CUSTODY_DEPOSIT_CALLERS: readonly ServiceName[] = ['svc-bank'];

const assetIdSchema = z.string().regex(/^[A-Za-z0-9]{1,16}$/);
const networkIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const decimalSchema = z.string().regex(/^(0|[1-9]\d{0,29})(\.\d{1,18})?$/);

export const PAY_CUSTODY_DEPOSIT_STATUSES = [
  'detected',
  'confirming',
  'credited',
  'below_minimum',
  'held_for_screening',
  'held_for_release',
  'on_hold',
  'held_travel_rule',
  'rejected',
  'reversed',
  'needs_review',
] as const;
export type PayCustodyDepositStatus = (typeof PAY_CUSTODY_DEPOSIT_STATUSES)[number];

export const PAY_CUSTODY_DEPOSIT_REASONS = [
  'below_minimum',
  'amount_mismatch',
  'unknown_asset',
  'minimum_unset',
  'confirmations_unset',
  'chain_reorg',
  'reversal_unfunded',
  'address_expired',
  'address_frozen',
  'travel_rule_unset',
  'travel_rule_declaration',
  'travel_rule_review',
  'travel_rule_counterparty',
  'travel_rule_expired',
] as const;
export type PayCustodyDepositReason = (typeof PAY_CUSTODY_DEPOSIT_REASONS)[number];

export const payCustodyDepositRecordSchema = z
  .object({
    id: z.string().min(1).max(128),
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    address: z.string().min(1).max(256).regex(/^\S+$/),
    txHash: z.string().min(1).max(128).regex(/^\S+$/),
    outputIndex: z.number().int().min(0).max(1_000_000),
    amount: decimalSchema,
    confirmations: z.number().int().min(0).max(1_000_000),
    confirmationsRequired: z.number().int().min(1).max(100_000).nullable(),
    status: z.enum(PAY_CUSTODY_DEPOSIT_STATUSES),
    reason: z.enum(PAY_CUSTODY_DEPOSIT_REASONS).nullable(),
    minimumDeposit: decimalSchema.nullable(),
    detectedAt: z.string().datetime(),
    creditedAt: z.string().datetime().nullable(),
  })
  .strict();
export type PayCustodyDepositRecord = z.infer<typeof payCustodyDepositRecordSchema>;

export const PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT = 200;

export const payCustodyDepositRecordsInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    assetId: assetIdSchema.optional(),
    networkId: networkIdSchema.optional(),
    statuses: z.array(z.enum(PAY_CUSTODY_DEPOSIT_STATUSES)).min(1).max(PAY_CUSTODY_DEPOSIT_STATUSES.length).optional(),
    txHash: z.string().min(1).max(128).regex(/^\S+$/).optional(),
    address: z.string().min(1).max(256).regex(/^\S+$/).optional(),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    limit: z.number().int().min(1).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT).default(50),
  })
  .strict();
export type PayCustodyDepositRecordsInput = z.input<typeof payCustodyDepositRecordsInputSchema>;

export const payCustodyDepositRecordsReplySchema = z
  .object({ items: z.array(payCustodyDepositRecordSchema).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT), total: z.number().int().min(0) })
  .strict();
export type PayCustodyDepositRecordsReply = z.infer<typeof payCustodyDepositRecordsReplySchema>;

export const PAY_CUSTODY_DEPOSIT_HELD_STATUSES = [
  'below_minimum',
  'held_for_screening',
  'held_for_release',
  'on_hold',
  'held_travel_rule',
] as const satisfies readonly PayCustodyDepositStatus[];

export const PAY_CUSTODY_OPEN_ITEM_KINDS = ['held', 'reversal_unfunded'] as const;

const signedDecimalSchema = z
  .string()
  .regex(/^-?(0|[1-9]\d{0,29})(\.\d{1,18})?$/)
  .refine((v) => !/^-0(\.0+)?$/.test(v), 'a zero is never negative');

export const payCustodyOpenItemSchema = z
  .object({
    depositId: z.string().min(1).max(128),
    kind: z.enum(PAY_CUSTODY_OPEN_ITEM_KINDS),
    userId: z.string().min(1).max(128),
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    txHash: z.string().min(1).max(128).regex(/^\S+$/),
    outputIndex: z.number().int().min(0).max(1_000_000),
    amount: decimalSchema,
    signedAmount: signedDecimalSchema,
    status: z.enum(PAY_CUSTODY_DEPOSIT_STATUSES),
    reason: z.enum(PAY_CUSTODY_DEPOSIT_REASONS).nullable(),
    detectedAt: z.string().datetime(),
  })
  .strict();
export type PayCustodyOpenItem = z.infer<typeof payCustodyOpenItemSchema>;

export const payCustodyOpenItemSumSchema = z
  .object({
    networkId: networkIdSchema,
    assetId: assetIdSchema,
    held: decimalSchema,
    heldCount: z.number().int().min(0),
    reversalUnfunded: decimalSchema,
    reversalUnfundedCount: z.number().int().min(0),
    net: signedDecimalSchema,
  })
  .strict();

export const payCustodyOpenItemsInputSchema = z
  .object({
    networkId: networkIdSchema.optional(),
    assetId: assetIdSchema.optional(),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    limit: z.number().int().min(1).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT).default(50),
  })
  .strict();
export type PayCustodyOpenItemsInput = z.input<typeof payCustodyOpenItemsInputSchema>;

export const PAY_CUSTODY_OPEN_ITEMS_RAIL = 'crypto-native';

export const payCustodyRailOpenItemsInputSchema = z
  .object({
    rail: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
    assetId: assetIdSchema.optional(),
    offset: z.number().int().min(0).max(1_000_000).default(0),
    limit: z.number().int().min(1).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT).default(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT),
  })
  .strict();

export const payCustodyOpenItemsReplySchema = z
  .object({
    items: z.array(payCustodyOpenItemSchema).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT),
    total: z.number().int().min(0),
    sums: z.array(payCustodyOpenItemSumSchema),
  })
  .strict();
export type PayCustodyOpenItemsReply = z.infer<typeof payCustodyOpenItemsReplySchema>;
