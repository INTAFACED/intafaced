import { z } from 'zod';
import { decimalSchema as money } from '../../shared/money';
import { linkedAccountSchema } from './contracts-accounts';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import type { BANK_CALENDAR_WINDOW } from '@intafaced/contracts/bank-calendar-procedures';

export const scheduleSchema = z.object({
  id: z.string(),
  assetId: z.string(),
  amount: money,
  cadence: z.string(),
  startsAt: z.string(),
  endsAt: z.string().nullable(),
  nextRunAt: z.string(),
  status: z.string(),
  revision: z.number().int().positive(),
  fromSpaceId: z.string().optional(),
  toSpaceId: z.string().nullable().optional(),
});

const quoteAmount = money.refine((v) => /^\d+(\.\d{1,18})?$/.test(v));
export const transferQuoteSchema = z.object({
  assetId: z.string().min(1).max(16),
  amount: quoteAmount,
  perTransferLimit: quoteAmount,
  dailyLimit: quoteAmount,
  spentToday: quoteAmount,
  remainingToday: quoteAmount.optional(),
  fee: quoteAmount,
  feeBlocker: z.string().nullable(),
  networkFee: quoteAmount.nullable().optional(),
  withinPerTransfer: z.boolean(),
  withinDaily: z.boolean(),
});

const directDebitCollectionSchema = z.object({
  id: z.string(),
  mandateId: z.string(),
  collectionId: z.string(),
  creditorName: z.string(),
  assetId: z.string(),
  amount: money,
  dueAt: z.string(),
  status: z.enum(['upcoming', 'processing', 'collected', 'failed', 'rejected']),
  failureCode: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
  partnerMoveId: z.string().nullable().default(null),
  presentedAt: z.string(),
  settledAt: z.string().nullable(),
  failureFee: z.null(),
  failureFeeBlocker: z.literal('bank.dd_failure_fee_unset').nullable(),
  refund: z.object({
    state: z.enum(['none', 'available', 'requested', 'closed', 'unset']),
    endsAt: z.string().nullable(),
    requestedAt: z.string().nullable(),
  }),
});
export type DirectDebitCollection = z.infer<typeof directDebitCollectionSchema>;
const directDebitMandateSchema = z.object({
  id: z.string(),
  creditorId: z.string(),
  creditorName: z.string(),
  reference: z.string(),
  assetId: z.string(),
  status: z.enum(['active', 'blocked']),
  blockedAt: z.string().nullable(),
  createdAt: z.string(),
  upcoming: z.array(directDebitCollectionSchema),
});
export type DirectDebitMandate = z.infer<typeof directDebitMandateSchema>;
const directDebitsViewSchema = z.object({
  scheme: z.object({
    status: z.enum(['unset', 'live']),
    standIn: z.string().nullable(),
    guaranteeDays: z.number().int().nullable(),
    blocker: z.literal('rail.bank').nullable(),
  }),
  mandates: z.array(directDebitMandateSchema),
  collections: z.array(directDebitCollectionSchema),
});
export type DirectDebitsView = z.infer<typeof directDebitsViewSchema>;
export { CALENDAR_SOURCES as calendarSources } from '@intafaced/contracts/bank-calendar-procedures';
export type CalendarView = ProcedureOutput<typeof BANK_CALENDAR_WINDOW>;
export type CalendarItem = CalendarView['items'][number];
export type CalendarSource = CalendarItem['source'];
export const reminderLeadChoices = [24, 48, 72, 168] as const;
const reminderRuleSchema = z.object({
  ruleKey: z.string(),
  leadHours: z.literal(reminderLeadChoices).nullable(),
  revision: z.number().int(),
  updatedAt: z.string(),
});
export type ReminderRule = z.infer<typeof reminderRuleSchema>;
const rulesViewSchema = z.object({
  reminder: reminderRuleSchema.nullable(),
  leadChoices: z.array(z.number().int()),
  moneyRules: z.object({ state: z.literal('not_set'), code: z.string() }),
});
export type RulesView = z.infer<typeof rulesViewSchema>;
export const rulesWrites = {
  setReminder: reminderRuleSchema,
  createMoneyRule: z.never(),
};
const cashOutQuoteSchema = z.object({
  assetId: z.string(),
  amount: money,
  available: money,
  heldAt: z.string().nullable().default(null),
  account: linkedAccountSchema,
  rail: z.literal('rail.bank'),
  fee: money.nullable(),
  receiveAmount: money.nullable(),
  receiveCurrency: z.string().nullable().default(null),
  blocker: z.string().nullable(),
  standIn: z.string().nullable().default(null),
});
export type CashOutQuote = z.infer<typeof cashOutQuoteSchema>;
const CASH_OUT_STATUSES = ['refused', 'processing', 'completed', 'failed', 'cancelled', 'returned'] as const;
const cashOutRequestSchema = z.object({
  requestId: z.string(),
  assetId: z.string(),
  amount: money,
  linkedAccountId: z.string(),
  rail: z.literal('rail.bank'),
  status: z.enum(CASH_OUT_STATUSES),
  refusalCode: z.string().nullable(),
  fee: money.nullable().default(null),
  receiveAmount: money.nullable().default(null),
  receiveCurrency: z.string().nullable().default(null),
  payoutRef: z.string().nullable().default(null),
  ledgerTxId: z.string().nullable().default(null),
  heldAt: z.string().nullable().default(null),
  partnerMoveId: z.string().nullable().default(null),
  failureCode: z.string().nullable().default(null),
  returnedAmount: money.nullable().default(null),
  remainsPaidOut: money.nullable().default(null),
  createdAt: z.string(),
  completedAt: z.string().nullable().default(null),
  failedAt: z.string().nullable().default(null),
  cancelledAt: z.string().nullable().default(null),
  returnedAt: z.string().nullable().default(null),
});
export type CashOutRequest = z.infer<typeof cashOutRequestSchema>;
const cashOutReceiptSchema = z.object({
  fileName: z.string(),
  text: z.string(),
  ledgerTxId: z.string().nullable(),
  partnerMoveId: z.string().nullable().default(null),
  sha256: z.string(),
  signature: z.string(),
});
export type CashOutReceipt = z.infer<typeof cashOutReceiptSchema>;
const BANK_RAILS = ['ach', 'wire', 'instant', 'sepa', 'proxy'] as const;
const regionNoticeSchema = z.object({
  region: z.string(),
  blocked: z.boolean(),
  code: z.string().nullable(),
  restriction: z.string().nullable(),
  blockedBy: z.string().nullable(),
  wording: z.string().nullable(),
});
export type RegionNotice = z.infer<typeof regionNoticeSchema>;

const railRequirementsSchema = z.object({
  rails: z.array(
    z.object({
      rail: z.enum(BANK_RAILS),
      fields: z.array(z.object({ name: z.string(), required: z.boolean(), choices: z.array(z.string()).nullable() })),
      partner: z.string().nullable(),
      blocker: z.string().nullable(),
    }),
  ),
  countries: z.array(z.object({ country: z.string(), rails: z.array(z.enum(BANK_RAILS)) })),
});
export type RailRequirements = z.infer<typeof railRequirementsSchema>;
const railSendSchema = z.object({
  requestId: z.string(),
  fromSpaceId: z.string(),
  assetId: z.string(),
  amount: money,
  rail: z.enum(BANK_RAILS),
  recipient: z.string(),
  status: z.literal('refused'),
  refusalCode: z.string(),
  createdAt: z.string(),
});
export type RailSend = z.infer<typeof railSendSchema>;
const railPayeeSchema = z.object({
  payeeId: z.string(),
  nickname: z.string(),
  country: z.string(),
  rail: z.enum(BANK_RAILS),
  recipient: z.string(),
  verification: z.literal('cannot_check'),
  verificationRail: z.string(),
  addedAt: z.string(),
  cooling: z.object({ state: z.enum(['unset', 'active', 'open']), endsAt: z.string().nullable() }),
  scamWarning: z.object({ state: z.enum(['unread', 'read']), readAt: z.string().nullable() }),
});
export type RailPayee = z.infer<typeof railPayeeSchema>;
