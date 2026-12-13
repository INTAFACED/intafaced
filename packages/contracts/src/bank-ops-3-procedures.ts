import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { actionApprovalFields, amountString, signedAmountString } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_OPS_ACCRUE_INTEREST = defineProcedure({
  ...base,
  name: 'bank.ops.accrueInterest',
  kind: 'mutation',
  path: 'ops.accrueInterest',
  access: { caller: 'service', callers: ['svc-bank'], forbidden: 'ops job is callable only as svc-bank' },
  refusals: {},
  input: z.object({ poolId: z.string().guid().optional(), at: z.string().datetime({ offset: true }).optional() }),
  output: z.object({
    results: z.array(
      z.object({
        poolId: z.string(),
        date: z.string(),
        paid: amountString,
        recipients: z.number().int(),
        alreadyAccrued: z.boolean(),
      }),
    ),
    failures: z.array(
      z.object({
        poolId: z.string(),
        reason: z.string(),
        code: z.string().optional(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_ABANDON_PENDING_LOAN = defineProcedure({
  ...base,
  name: 'bank.ops.abandonPendingLoan',
  kind: 'mutation',
  path: 'ops.abandonPendingLoan',
  access: { caller: 'scope', scope: 'admin:treasury' },
  refusals: {},
  input: z.object({ loanId: z.string().guid(), ...actionApprovalFields }),
  output: z.object({
    released: amountString,
    ledgerTxId: z.string().nullable(),
    adopted: z.boolean(),
    drawLedgerTxId: z.string().nullable(),
    confirmOperatorId: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { loanId: '22222222-2222-4222-8222-222222222222' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_RECONCILE_LOAN_RESERVE = defineProcedure({
  ...base,
  name: 'bank.ops.reconcileLoanReserve',
  kind: 'query',
  path: 'ops.reconcileLoanReserve',
  access: { caller: 'scope', scope: 'admin:treasury' },
  refusals: {},
  input: z.object({ debtAssetId: z.string().min(1).max(16) }),
  output: z.object({
    reserveBalance: amountString,
    outstandingPrincipal: amountString,
    badDebt: amountString,
    funded: amountString,
    drift: signedAmountString,
    independent: z.boolean(),
    insuranceCapacity: amountString,
  }),
  samples: [
    { verdict: 'accept', input: { debtAssetId: 'placeholder' } },
    { verdict: 'refuse', input: 42 },
  ],
});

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

export const customerCardOutput = cardOutput.omit({ shippingAddress: true });

export const BANK_OPS_CUSTOMER_CARDS = defineProcedure({
  ...base,
  name: 'bank.ops.customerCards',
  kind: 'query',
  path: 'ops.customerCards',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z
    .object({
      userId: z.string().guid(),
      limit: z.number().int().min(1).max(200).optional(),
    })
    .strict(),
  output: z.object({ userId: z.string(), cards: z.array(customerCardOutput) }),
  samples: [
    { verdict: 'accept', input: { userId: '00000000-0000-4000-8000-000000000001', limit: 50 } },
    { verdict: 'refuse', input: 42 },
  ],
});
