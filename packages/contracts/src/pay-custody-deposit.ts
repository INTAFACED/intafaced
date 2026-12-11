import { z } from 'zod';
import type { ServiceName } from './service-keys.js';

export const PAY_CUSTODY_DEPOSIT_CATALOGUE_PATH = '/internal/custody-deposits/catalogue' as const;
export const PAY_CUSTODY_DEPOSIT_ADDRESS_PATH = '/internal/custody-deposits/address' as const;
export const PAY_CUSTODY_DEPOSIT_RECORDS_PATH = '/internal/custody-deposits/records' as const;

export const PAY_CUSTODY_DEPOSIT_CALLERS: readonly ServiceName[] = ['svc-bank'];

const assetIdSchema = z.string().regex(/^[A-Za-z0-9]{1,16}$/);
const networkIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const decimalSchema = z.string().regex(/^(0|[1-9]\d{0,29})(\.\d{1,18})?$/);

export const PAY_CUSTODY_DEPOSIT_UNSUPPORTED_MAX = 20;
export const PAY_CUSTODY_DEPOSIT_UNSUPPORTED_CASE_MAX = 280;

const unsupportedCaseSchema = z
  .string()
  .min(1)
  .max(PAY_CUSTODY_DEPOSIT_UNSUPPORTED_CASE_MAX)
  .refine((value) => value.trim() === value, 'an unsupported case is sent trimmed');

export const payCustodyDepositEntrySchema = z
  .object({
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    label: z.string().min(1).max(64),
    minimumDeposit: decimalSchema,
    confirmationsRequired: z.number().int().min(1).max(100_000),
    estimatedArrivalMinutes: z.number().int().min(1).max(100_000),
    memoRequired: z.boolean(),
    sharedAddressGroup: z.string().min(1).max(64).nullable(),
    unsupported: z
      .array(unsupportedCaseSchema)
      .min(1)
      .max(PAY_CUSTODY_DEPOSIT_UNSUPPORTED_MAX)
      .refine((cases) => new Set(cases).size === cases.length, 'each unsupported case once')
      .optional(),
  })
  .strict();
export type PayCustodyDepositEntry = z.infer<typeof payCustodyDepositEntrySchema>;

export const payCustodyDepositHaltedSchema = z
  .object({
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    label: z.string().min(1).max(64),
    haltNote: z.string().min(1).max(280).nullable(),
  })
  .strict();
export type PayCustodyDepositHalted = z.infer<typeof payCustodyDepositHaltedSchema>;

export const payCustodyDepositCatalogueSchema = z
  .object({
    entries: z.array(payCustodyDepositEntrySchema).max(500),
    halted: z.array(payCustodyDepositHaltedSchema).max(500).optional(),
  })
  .strict();
export type PayCustodyDepositCatalogue = z.infer<typeof payCustodyDepositCatalogueSchema>;

export const PAY_CUSTODY_DEPOSIT_MAX_ADDRESS_INDEX = 9999;

export const payCustodyDepositAddressInputSchema = z
  .object({
    userId: z.string().min(1).max(128),
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    addressIndex: z.number().int().min(0).max(PAY_CUSTODY_DEPOSIT_MAX_ADDRESS_INDEX).optional(),
    expiresAt: z.string().datetime().optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    const extra = (input.addressIndex ?? 0) > 0;
    if (extra && input.expiresAt === undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['expiresAt'], message: 'an extra address needs its expiry' });
    }
    if (!extra && input.expiresAt !== undefined) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['expiresAt'], message: 'the first address does not expire' });
    }
  });
export type PayCustodyDepositAddressInput = z.infer<typeof payCustodyDepositAddressInputSchema>;

export const payCustodyDepositAddressSchema = z
  .object({
    address: z.string().min(1).max(256).regex(/^\S+$/),
    memo: z.string().min(1).max(128).nullable(),
    qrPayload: z.string().min(1).max(512).nullable(),
    addressIndex: z.number().int().min(0).max(PAY_CUSTODY_DEPOSIT_MAX_ADDRESS_INDEX).optional(),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .strict();
export type PayCustodyDepositAddress = z.infer<typeof payCustodyDepositAddressSchema>;

export const PAY_CUSTODY_DEPOSIT_REFUSALS = [
  'pay.deposit_pair_unpublished',
  'pay.deposit_source_unset',
  'pay.deposit_address_expiry_past',
] as const;
export type PayCustodyDepositRefusal = (typeof PAY_CUSTODY_DEPOSIT_REFUSALS)[number];

export const payCustodyDepositAddressReplySchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('issued'), address: payCustodyDepositAddressSchema }).strict(),
  z.object({ state: z.literal('refused'), code: z.enum(PAY_CUSTODY_DEPOSIT_REFUSALS) }).strict(),
]);
export type PayCustodyDepositAddressReply = z.infer<typeof payCustodyDepositAddressReplySchema>;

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

export const PAY_CUSTODY_DEPOSIT_PENDING_STATUSES = ['detected', 'confirming'] as const satisfies readonly PayCustodyDepositStatus[];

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

export type PayCustodyDepositCatalogueResult =
  { state: 'ok'; catalogue: PayCustodyDepositCatalogue } | { state: 'unavailable'; code: 'pay.custody_deposit_unavailable' };
export type PayCustodyDepositAddressResult =
  PayCustodyDepositAddressReply | { state: 'unavailable'; code: 'pay.custody_deposit_unavailable' };

export type PayCustodyDepositRecordsResult =
  { state: 'ok'; records: PayCustodyDepositRecordsReply } | { state: 'unavailable'; code: 'pay.custody_deposit_unavailable' };

export interface PayCustodyDepositPort {
  catalogue(): Promise<PayCustodyDepositCatalogueResult>;
  address(input: PayCustodyDepositAddressInput): Promise<PayCustodyDepositAddressResult>;
  records(input: PayCustodyDepositRecordsInput): Promise<PayCustodyDepositRecordsResult>;
}

export const PAY_CUSTODY_DEPOSIT_HELD_STATUSES = [
  'below_minimum',
  'held_for_screening',
  'held_for_release',
  'on_hold',
  'held_travel_rule',
] as const satisfies readonly PayCustodyDepositStatus[];

export const PAY_CUSTODY_OPEN_ITEM_KINDS = ['held', 'reversal_unfunded'] as const;
export type PayCustodyOpenItemKind = (typeof PAY_CUSTODY_OPEN_ITEM_KINDS)[number];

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
export type PayCustodyOpenItemSum = z.infer<typeof payCustodyOpenItemSumSchema>;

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
export type PayCustodyRailOpenItemsInput = z.input<typeof payCustodyRailOpenItemsInputSchema>;

export const payCustodyOpenItemsReplySchema = z
  .object({
    items: z.array(payCustodyOpenItemSchema).max(PAY_CUSTODY_DEPOSIT_RECORDS_MAX_LIMIT),
    total: z.number().int().min(0),
    sums: z.array(payCustodyOpenItemSumSchema),
  })
  .strict();
export type PayCustodyOpenItemsReply = z.infer<typeof payCustodyOpenItemsReplySchema>;

export const PAY_DEPOSIT_TRAVEL_RULE_STATES = [
  'awaiting_declaration',
  'under_review',
  'counterparty_pending',
  'blocking_time_expired',
  'released',
] as const;
export type PayDepositTravelRuleState = (typeof PAY_DEPOSIT_TRAVEL_RULE_STATES)[number];

export const PAY_TRAVEL_RULE_FIELDS = [
  'originator_name',
  'originator_address',
  'originator_date_of_birth',
  'originator_national_identifier',
  'beneficiary_name',
  'beneficiary_address',
  'beneficiary_account',
  'beneficiary_institution',
  'beneficiary_wallet_type',
  'transfer_purpose',
  'self_or_third_party',
] as const;
export type PayTravelRuleField = (typeof PAY_TRAVEL_RULE_FIELDS)[number];

export const PAY_DEPOSIT_WALLET_TYPES = ['exchange', 'self_hosted'] as const;
export type PayDepositWalletType = (typeof PAY_DEPOSIT_WALLET_TYPES)[number];

export const payDepositTravelRuleViewSchema = z
  .object({
    depositId: z.string().uuid(),
    assetId: assetIdSchema,
    networkId: networkIdSchema,
    amount: decimalSchema,
    threshold: decimalSchema,
    state: z.enum(PAY_DEPOSIT_TRAVEL_RULE_STATES),
    requiredFields: z.array(z.enum(PAY_TRAVEL_RULE_FIELDS)),
    walletType: z.enum(PAY_DEPOSIT_WALLET_TYPES).nullable(),
    declaredAt: z.string().datetime().nullable(),
    waitDeadline: z.string().datetime().nullable(),
  })
  .strict();
export type PayDepositTravelRuleView = z.infer<typeof payDepositTravelRuleViewSchema>;

export const payDepositTravelRuleGetInputSchema = z.object({ depositId: z.string().uuid() }).strict();
export type PayDepositTravelRuleGetInput = z.infer<typeof payDepositTravelRuleGetInputSchema>;

const declaredValueSchema = z.string().trim().min(1).max(500);

export const payDepositTravelRuleDeclareInputSchema = z
  .object({
    depositId: z.string().uuid(),
    walletType: z.enum(PAY_DEPOSIT_WALLET_TYPES),
    fields: z.partialRecord(z.enum(PAY_TRAVEL_RULE_FIELDS), declaredValueSchema),
  })
  .strict();
export type PayDepositTravelRuleDeclareInput = z.infer<typeof payDepositTravelRuleDeclareInputSchema>;
