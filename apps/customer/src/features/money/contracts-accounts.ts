import { z } from 'zod';
import { decimalSchema as money, signedDecimalSchema } from '../../shared/money';

const detailSetSchema = z.object({
  id: z.string(),
  accountNumber: z.string().nullable(),
  sortCode: z.string().nullable(),
  routingNumber: z.string().nullable(),
  bsb: z.string().nullable(),
  iban: z.string().nullable(),
  bic: z.string().nullable(),
  partnerBank: z.string(),
  restrictions: z.array(z.string()),
});
const accountDetailsRowSchema = z.object({
  currency: z.string(),
  state: z.enum(['unavailable', 'pending_user', 'requirements_fulfilled', 'done']),
  blocker: z.literal('rail.bank').nullable(),
  sets: z.array(detailSetSchema),
});
export type AccountDetailsRow = z.infer<typeof accountDetailsRowSchema>;
export type AccountDetailSet = z.infer<typeof detailSetSchema>;
const eligibilitySchema = z.object({
  rules: z.object({
    countries: z.array(z.string()),
    entityTypes: z.array(z.string()),
    productRestrictions: z.array(z.object({ product: z.string(), restriction: z.string() })),
  }),
  verdict: z
    .object({
      region: z.string(),
      status: z.enum(['open', 'restricted', 'blocked']),
      minTier: z.string(),
      notes: z.string().nullable(),
      source: z.literal('JURISDICTION_MATRIX'),
      listed: z.boolean(),
    })
    .nullable(),
});
export type Eligibility = z.infer<typeof eligibilitySchema>;
const accountTermsSchema = z.object({
  tier: z.string(),
  version: z.string(),
  currency: z.string(),
  monthlyFee: money,
  minimumBalance: money,
  overdraftFee: money.nullable(),
  included: z.array(z.string()),
  overdraftBlocker: z.literal('bank.overdraft_switched_off').nullable().optional(),
});
export type AccountTerms = z.infer<typeof accountTermsSchema>;
const accountCurrencySchema = z.object({ assetId: z.string(), spaceId: z.string(), balance: money });
export type AccountCurrency = z.infer<typeof accountCurrencySchema>;
const ADD_MONEY_METHODS = ['bank_transfer', 'pay_by_bank', 'card', 'wallet_pay'] as const;
export type AddMoneyMethod = (typeof ADD_MONEY_METHODS)[number];
const addMoneyQuoteSchema = z.object({
  quoteId: z.string(),
  assetId: z.string(),
  amount: money,
  method: z.enum(ADD_MONEY_METHODS),
  payAmount: money,
  fee: money,
  payCurrency: z.string(),
  expiresAt: z.string(),
  deliveryEstimate: z.string().nullable(),
});
const addMoneyMethodsSchema = z.object({
  methods: z.array(
    z.object({
      method: z.enum(ADD_MONEY_METHODS),
      rail: z.enum(['rail.bank', 'rail.card']),
      quote: addMoneyQuoteSchema.nullable(),
      blocker: z.string().nullable(),
      standIn: z.string().nullable().default(null),
      payStandIn: z.string().nullable().default(null),
    }),
  ),
});
export type AddMoneyOption = z.infer<typeof addMoneyMethodsSchema>['methods'][number];
export const addMoneyRequestSchema = z.object({
  requestId: z.string(),
  assetId: z.string(),
  amount: money,
  method: z.enum(ADD_MONEY_METHODS),
  country: z.string(),
  rail: z.enum(['rail.bank', 'rail.card']),
  status: z.enum(['opening', 'refused', 'opened', 'pending', 'credited', 'returned', 'delivered']),
  refusalCode: z.string().nullable(),
  onramp: z
    .object({
      onrampId: z.string(),
      assetId: z.string(),
      amount: money,
      payAmount: money,
      fee: money,
      payCurrency: z.string(),
      status: z.literal('pending_payment'),
      hostedUrl: z.string().nullable(),
      bankInstructions: z.object({ reference: z.string(), accountName: z.string(), accountRef: z.string() }).nullable(),
    })
    .nullable(),
  createdAt: z.string(),
  openedAt: z.string().nullable().default(null),
  pendingAt: z.string().nullable().default(null),
  creditedAt: z.string().nullable().default(null),
  creditedAmount: money.nullable().default(null),
  returnedAt: z.string().nullable().default(null),
  walletAddress: z.string().nullable().default(null),
  deliveredAt: z.string().nullable().default(null),
  deliveryTx: z.string().nullable().default(null),
});
export type AddMoneyRequest = z.infer<typeof addMoneyRequestSchema>;
export const linkedAccountSchema = z.object({
  accountId: z.string(),
  label: z.string(),
  holderName: z.string(),
  ibanMasked: z.string(),
  country: z.string(),
  state: z.enum(['unverified', 'verified']),
  usable: z.boolean(),
  blocker: z.enum(['bank.linked_account_unverified', 'bank.offramp_cooling_unset', 'bank.offramp_cooling_active']).nullable(),
  verificationRail: z.literal('rail.bank').nullable(),
  linkedAt: z.string(),
  coolingOffEndsAt: z.string().nullable(),
});
export type LinkedAccount = z.infer<typeof linkedAccountSchema>;

const incomingLineSchema = z.object({
  id: z.string(),
  kind: z.enum(['deposit', 'welcome_funds', 'transfer_in']),
  direction: z.literal('in'),
  asset: z.string(),
  amount: money,
  postedAt: z.string(),
  txId: z.string(),
  counterparty: z.object({ handle: z.string() }).nullable(),
});
export type IncomingLine = z.infer<typeof incomingLineSchema>;
export const incomingPageSchema = z.object({ items: z.array(incomingLineSchema), nextCursor: z.string().nullable() });
const recoveryAccountSchema = z.object({
  ownerType: z.enum(['user', 'subaccount']),
  assetId: z.string(),
  kind: z.string(),
  spaceId: z.string().nullable(),
  spaceName: z.string().nullable(),
  amount: signedDecimalSchema,
});
export type RecoveryAccount = z.infer<typeof recoveryAccountSchema>;
const recoveryClaimSchema = z.object({
  claimId: z.string(),
  status: z.enum(['open', 'executed']),
  round: z.number().int(),
  createdAt: z.string(),
  executedAt: z.string().nullable(),
});
const recoveryEstateSchema = z.object({
  userId: z.string(),
  handle: z.string(),
  threshold: z.number().int().min(1),
  liveKeys: z.number().int().min(0),
  claim: recoveryClaimSchema.nullable(),
  sweepable: z.array(recoveryAccountSchema),
  held: z.array(recoveryAccountSchema),
  blockers: z.array(recoveryAccountSchema),
});
export type RecoveryEstate = z.infer<typeof recoveryEstateSchema>;
const recoverySweepSchema = z.object({
  round: z.number().int(),
  ownerType: z.enum(['user', 'subaccount']),
  spaceId: z.string().nullable(),
  assetId: z.string(),
  amount: money,
  status: z.enum(['pending', 'posted', 'refused']),
  ledgerTxId: z.string().nullable(),
  refusalCode: z.string().nullable(),
});
export type RecoverySweep = z.infer<typeof recoverySweepSchema>;
const salaryCreditSchema = z.object({
  networkId: z.string(),
  assetId: z.string(),
  amount: money,
  originatorName: z.string(),
  state: z.enum(['pending', 'received', 'returned', 'reversed']),
  refusalCode: z.string().nullable(),
  creditMoveId: z.string().nullable(),
  reversalMoveId: z.string().nullable(),
  createdAt: z.string(),
  receivedAt: z.string().nullable(),
  reversedAt: z.string().nullable(),
  legs: z.array(
    z.object({
      position: z.number().int(),
      spaceId: z.string(),
      amount: money,
      status: z.enum(['pending', 'settled', 'rejected', 'unsplit']),
      moveId: z.string().nullable(),
      rejectionCode: z.string().nullable(),
      unsplitMoveId: z.string().nullable(),
    }),
  ),
});
export type SalaryCredit = z.infer<typeof salaryCreditSchema>;
