import { z } from 'zod';
import { decimalSchema as money, signedDecimalSchema } from '../../shared/money';

export const loanSchema = z.object({
  id: z.string(),
  productId: z.string(),
  debtAssetId: z.string(),
  collateralAssetId: z.string(),
  principal: money,
  outstandingPrincipal: money,
  outstandingInterest: money,
  collateral: money,
  aprBps: z.number().int(),
  status: z.string(),
  marginCalledAt: z.string().nullable(),
});
const loanQuoteSchema = z.object({
  productId: z.string(),
  debtAssetId: z.string(),
  collateralAssetId: z.string(),
  quoteAssetId: z.string(),
  principal: money,
  requiredCollateral: money,
  startingLtvBps: z.number().int(),
  maxLtvBps: z.number().int(),
  liquidationLtvBps: z.number().int(),
  liquidationPrice: money,
  debtPrice: money,
  collateralPrice: money,
  pricedAt: z.string(),
});
export type LoanQuote = z.infer<typeof loanQuoteSchema>;
export const LOAN_ELIGIBILITY_KEYS = ['lending_policy', 'product_open', 'assets_open', 'origination_fee', 'jurisdiction_rules'] as const;
const loanEligibilitySchema = z.object({
  productId: z.string(),
  eligible: z.boolean(),
  reasons: z.array(
    z.object({ key: z.enum(LOAN_ELIGIBILITY_KEYS), state: z.enum(['met', 'unmet', 'not_set']), code: z.string().nullable() }),
  ),
});
export type LoanEligibility = z.infer<typeof loanEligibilitySchema>;
const loanFeesSchema = z.object({
  productId: z.string(),
  assetId: z.string(),
  origination: z.discriminatedUnion('status', [
    z.object({ status: z.literal('not_set') }),
    z.object({ status: z.literal('published'), bps: z.number().int(), amount: money.nullable(), collectable: z.boolean() }),
  ]),
});
export type LoanFees = z.infer<typeof loanFeesSchema>;
const loanTermsSchema = z.object({
  loanId: z.string(),
  productId: z.string(),
  debtAssetId: z.string(),
  collateralAssetId: z.string(),
  principal: money,
  openingCollateral: money.nullable(),
  aprBps: z.number().int(),
  marginCallLtvBps: z.number().int().nullable(),
  liquidationLtvBps: z.number().int().nullable(),
  openedAt: z.string(),
});
export type LoanTerms = z.infer<typeof loanTermsSchema>;
const loanProjectionSchema = z.object({
  loanId: z.string(),
  kind: z.literal('projection'),
  obligation: z.literal(false),
  aprBps: z.number().int(),
  days: z.number().int(),
  openingPrincipal: money,
  openingInterest: money,
  extraApplied: money.nullable(),
  rows: z.array(z.object({ date: z.string(), basis: money, interest: money, principal: money, debt: money })),
});
export type LoanProjection = z.infer<typeof loanProjectionSchema>;
const payoffQuoteSchema = z.object({
  loanId: z.string(),
  principal: money,
  interest: money,
  fee: money,
  total: money,
  assetId: z.string(),
  interestThrough: z.string(),
  validUntil: z.string(),
});
export type PayoffQuote = z.infer<typeof payoffQuoteSchema>;

export const loanStatementSchema = z.object({
  format: z.literal('csv'),
  filename: z.string(),
  contentType: z.string(),
  bodyBase64: z.string(),
  sha256: z.string(),
  signature: z.string(),
  rowCount: z.number().int().nonnegative(),
  provisional: z.boolean(),
  openingPrincipal: money,
  openingInterest: money,
  closingPrincipal: money,
  closingInterest: money,
  generatedAt: z.string(),
});
export type LoanStatement = z.infer<typeof loanStatementSchema>;
const loanInterestRowsSchema = z.object({
  loanId: z.string(),
  assetId: z.string(),
  days: z.array(z.object({ date: z.string(), rateBps: z.number().int(), basis: money, interest: money })),
  earlierDays: z.number().int().nonnegative(),
  corrections: z.array(z.object({ id: z.string(), at: z.string(), amount: signedDecimalSchema, reason: z.string() })),
  accrued: money,
  corrected: signedDecimalSchema,
  paid: money,
  owed: money,
});
export type LoanInterestRows = z.infer<typeof loanInterestRowsSchema>;
const loanLedgerCheckSchema = z.object({
  loanId: z.string(),
  status: z.enum(['agrees', 'differs', 'pending']),
  checked: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  collateralHeld: money,
  collateralExpected: signedDecimalSchema,
  mismatches: z.array(z.object({ kind: z.string(), ref: z.string(), problem: z.string() })),
  checkedAt: z.string(),
});
export type LoanLedgerCheck = z.infer<typeof loanLedgerCheckSchema>;

