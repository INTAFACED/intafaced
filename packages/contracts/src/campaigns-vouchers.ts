import { z } from 'zod';
import { asset, campaignDecimal, id, iso } from './campaigns-base.js';
import { REWARD_STATES } from './campaigns-rewards.js';

export const VOUCHER_STATES = [
  'generated',
  'published',
  'active',
  'claimed',
  'partially_used',
  'used',
  'expired',
  'forfeited',
  'deactivated',
] as const;
export type VoucherState = (typeof VOUCHER_STATES)[number];

export const feeSaverTermsSchema = z
  .object({ discountBps: z.number().int().min(1).max(10_000), orders: z.number().int().min(1).max(1000) })
  .strict();
export type FeeSaverTerms = z.infer<typeof feeSaverTermsSchema>;

export const feeRebateTermsSchema = z
  .object({ rebateBps: z.number().int().min(1).max(10_000), delaySeconds: z.number().int().min(0).max(31_536_000) })
  .strict();
export type FeeRebateTerms = z.infer<typeof feeRebateTermsSchema>;

export const VOUCHER_KINDS = ['cash', 'fee_saver', 'fee_rebate'] as const;
export type VoucherKind = (typeof VOUCHER_KINDS)[number];

export const campaignVoucherSchema = z.object({
  id,
  campaignId: id,
  code: z.string(),
  revision: z.number().int().positive(),
  face: z.object({ asset, amount: campaignDecimal }),
  kind: z.enum(VOUCHER_KINDS).default('cash'),
  feeSaver: feeSaverTermsSchema.nullable().default(null),
  feeRebate: feeRebateTermsSchema.nullable().default(null),
  state: z.enum(VOUCHER_STATES),
  issuedBy: z.string(),
  issuedAt: iso,
  claimBy: iso.nullable().default(null),
  useBy: iso.nullable().default(null),
});
export type CampaignVoucher = z.infer<typeof campaignVoucherSchema>;

export const campaignLimitsSchema = z
  .object({
    perCustomer: z
      .object({
        count: z.number().int().min(1).max(1_000_000).nullable(),
        periodSeconds: z.number().int().min(60).max(31_536_000).nullable(),
      })
      .strict()
      .nullable(),
    totalRedemptions: z.number().int().min(1).max(100_000_000).nullable(),
  })
  .strict();
export type CampaignLimits = z.infer<typeof campaignLimitsSchema>;

export const voucherWindowSchema = z.object({
  claimBy: iso.nullable(),
  useBy: iso.nullable(),
  feeSaver: feeSaverTermsSchema.nullable().optional(),
  feeRebate: feeRebateTermsSchema.nullable().optional(),
});
export type VoucherWindow = z.infer<typeof voucherWindowSchema>;

export const voucherCode = z.string().regex(/^[A-Za-z0-9-]{4,32}$/);
export const voucherIssueInputSchema = z.object({ campaignId: id, code: voucherCode }).strict();
export const VOUCHER_LIST_LIMIT = 500;

export const voucherListInputSchema = z.object({ campaignId: id }).strict();

export const voucherCodeInputSchema = z.object({ code: voucherCode }).strict();

export const voucherValidationSchema = z.object({
  claimable: z.literal(true),
  campaignName: z.string(),
  face: z.object({ asset, amount: campaignDecimal }),
  claimBy: iso,
  useBy: iso,
  feeSaver: feeSaverTermsSchema.nullable().default(null),
  feeRebate: feeRebateTermsSchema.nullable().default(null),
});
export type VoucherValidation = z.infer<typeof voucherValidationSchema>;

export const voucherRedemptionSchema = z.object({
  sequence: z.number().int().positive(),
  amount: campaignDecimal,
  createdAt: iso,
  reward: z.object({
    rewardKey: z.string(),
    state: z.enum(REWARD_STATES),
    reason: z.string().nullable(),
    ledgerTxId: z.string().nullable(),
    postedAt: iso.nullable(),
    owed: z.object({ txId: z.string(), at: iso }).nullable().default(null),
    payout: z.object({ chainTx: z.string(), toWallet: z.string(), at: iso }).nullable().default(null),
  }),
});
export type VoucherRedemption = z.infer<typeof voucherRedemptionSchema>;

export const myVoucherSchema = z.object({
  id,
  code: z.string(),
  campaignId: id,
  campaignName: z.string(),
  state: z.enum(VOUCHER_STATES),
  face: z.object({ asset, amount: campaignDecimal }),
  used: campaignDecimal,
  remaining: campaignDecimal,
  claimedAt: iso,
  useBy: iso,
  expiredAt: iso.nullable(),
  redemptions: z.array(voucherRedemptionSchema),
  kind: z.enum(VOUCHER_KINDS).default('cash'),
  feeSaver: z
    .object({
      discountBps: z.number().int().min(1).max(10_000),
      orders: z.number().int().min(1),
      uses: z.array(z.object({ sequence: z.number().int().positive(), orderKey: z.string(), at: iso })),
    })
    .nullable()
    .default(null),
  feeRebate: z
    .object({
      rebateBps: z.number().int().min(1).max(10_000),
      delaySeconds: z.number().int().min(0),
      accruals: z.array(
        z.object({
          sequence: z.number().int().positive(),
          fillId: z.string(),
          builderFee: campaignDecimal,
          amount: campaignDecimal,
          filledAt: iso,
          payableAt: iso,
        }),
      ),
    })
    .nullable()
    .default(null),
});
export type MyVoucher = z.infer<typeof myVoucherSchema>;

export const MY_VOUCHERS_LIMIT = 200;
export const myVouchersSchema = z.object({ vouchers: z.array(myVoucherSchema) });
export type MyVouchers = z.infer<typeof myVouchersSchema>;

export const voucherRedeemInputSchema = z
  .object({ voucherId: id, amount: z.string().max(40), sequence: z.number().int().min(1).max(1000) })
  .strict();
export const voucherRedeemResultSchema = z.object({
  redemption: voucherRedemptionSchema,
  voucher: myVoucherSchema,
  created: z.boolean(),
});
export type VoucherRedeemResult = z.infer<typeof voucherRedeemResultSchema>;
