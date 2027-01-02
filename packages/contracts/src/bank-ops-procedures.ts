import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const signed = z.string().regex(/^-?\d+(\.\d{1,18})?$/);

export const signedAmount = z.string().regex(/^-?\d+(\.\d{1,18})?$/);

export const BALANCE_ENTRIES_MAX_LIMIT = 200;

export const BALANCE_ENTRIES_DEFAULT_LIMIT = 50;

export const BANK_OPS_CUSTOMER_TRANSFERS = defineProcedure({
  ...base,
  name: 'bank.ops.customerTransfers',
  kind: 'query',
  path: 'ops.customerTransfers',
  access: { caller: 'scope', scope: 'admin:read' },
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200) }).strict(),
  output: z.object({
    userId: z.string(),
    transfers: z.array(
      z.object({
        id: z.string(),
        direction: z.enum(['sent', 'received']),
        counterpartyUserId: z.string(),
        amount: z.string().regex(/^\d+(\.\d{1,18})?$/),
        assetId: assetIdSchema,
        status: z.string(),
        ledgerTxId: z.string().nullable(),
        createdAt: z.string(),
      }),
    ),
    truncated: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 200 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CUSTOMER_BALANCES = defineProcedure({
  ...base,
  name: 'bank.ops.customerBalances',
  kind: 'query',
  path: 'ops.customerBalances',
  access: { caller: 'anyScope', scopes: ['admin:read', 'admin:treasury'] },
  input: z.object({ userId: z.string().guid() }).strict(),
  output: z.object({
    userId: z.string(),
    assets: z.array(
      z.object({
        assetId: assetIdSchema,
        total: signedAmount,
        available: signedAmount,
        hold: signedAmount,
        escrow: signedAmount,
        stake: signedAmount,
        collateral: signedAmount,
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_CUSTOMER_PARTNER_BALANCES = defineProcedure({
  ...base,
  name: 'bank.ops.customerPartnerBalances',
  kind: 'query',
  path: 'ops.customerPartnerBalances',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: { 'bank.ops_audit_unavailable': 'SERVICE_UNAVAILABLE', 'bank.partner_balance_not_known': 'PRECONDITION_FAILED' },
  input: z.object({ userId: z.string().guid() }).strict(),
  output: z.object({
    userId: z.string(),
    heldByPartner: z.boolean(),
    spaces: z.array(
      z.object({
        spaceId: z.string(),
        assetId: assetIdSchema,
        kind: z.string(),
        name: z.string(),
        balance: signedAmount,
        source: z.string(),
        asOf: z.string(),
        state: z.enum(['known', 'stale']),
        staleAfterMs: z.number(),
      }),
    ),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: { userId: '11111111-1111-4111-8111-111111111111', extra: 1 } },
  ],
});

export const BANK_OPS_CUSTOMER_BALANCE_ENTRIES = defineProcedure({
  ...base,
  name: 'bank.ops.customerBalanceEntries',
  kind: 'query',
  path: 'ops.customerBalanceEntries',
  access: { caller: 'scope', scope: 'admin:treasury' },
  input: z
    .object({
      userId: z.string().guid(),
      assetId: assetIdSchema.min(1).max(16),
      cursor: z.string().min(1).max(16).optional(),
      limit: z.number().int().min(1).max(BALANCE_ENTRIES_MAX_LIMIT).default(BALANCE_ENTRIES_DEFAULT_LIMIT),
    })
    .strict(),
  output: z.object({
    assetId: assetIdSchema,
    entries: z.array(
      z.object({
        entryId: z.string().nullable(),
        txId: z.string(),
        accountId: z.string(),
        reason: z.string(),
        direction: z.enum(['debit', 'credit']),
        amount: signedAmount,
        postedAt: z.string(),
      }),
    ),
    nextCursor: z.string().nullable(),
    sumCheck: z.object({ ok: z.literal(true), entriesSum: signedAmount, balance: signedAmount, entryCount: z.number().int() }),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', assetId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_OPS_SET_CARD_STATUS = defineProcedure({
  ...base,
  name: 'bank.ops.setCardStatus',
  kind: 'mutation',
  path: 'ops.setCardStatus',
  access: { caller: 'scope', scope: 'admin:treasury' },
  input: z.object({
    cardId: z.string().guid(),
    status: z.enum(['frozen', 'active']),
    reason: z.string(),
    approvalId: z.string().max(128).nullish(),
    operationId: z.string().max(128).nullish(),
    clientRequestId: z.string().min(1),
  }),
  output: z.object({ cardId: z.string().guid(), status: z.enum(['frozen', 'active']), frozenBy: z.enum(['operator']).nullable() }),
  samples: [
    {
      verdict: 'accept',
      input: { cardId: '11111111-1111-4111-8111-111111111111', status: 'frozen', reason: 'USDC', clientRequestId: 'USDC' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PARTNER_PAY_IN_RECON_VERDICTS = ['matched', 'break', 'nothing_to_compare'] as const;
export const PARTNER_PAY_IN_LINE_STATUSES = ['matched', 'not_reported_by_partner', 'not_in_app', 'amounts_differ'] as const;

const partnerPayInReconTotal = z.object({
  assetId: assetIdSchema,
  appTotal: amountString,
  partnerTotal: amountString,
  difference: signed,
  matched: z.boolean(),
});

const partnerPayInReconLine = z.object({
  key: z.string(),
  userId: z.string(),
  assetId: assetIdSchema,
  at: z.string().datetime({ offset: true }),
  appAmount: amountString.nullable(),
  partnerAmount: amountString.nullable(),
  partnerAssetId: assetIdSchema.nullable(),
  status: z.enum(PARTNER_PAY_IN_LINE_STATUSES),
});

export const partnerPayInReconSide = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('unknown'),
    partnerId: z.string().nullable(),
    displayName: z.string().nullable(),
    test: z.boolean().nullable(),
    code: z.string(),
    message: z.string(),
  }),
  z.object({
    state: z.literal('read'),
    partnerId: z.string(),
    displayName: z.string(),
    test: z.boolean(),
    asOf: z.string().datetime({ offset: true }),
    verdict: z.enum(PARTNER_PAY_IN_RECON_VERDICTS),
    matched: z.boolean(),
    compared: z.number().int().nonnegative(),
    totals: z.array(partnerPayInReconTotal),
    lines: z.array(partnerPayInReconLine),
  }),
]);

export const partnerPayInReconOutput = z.object({
  from: z.string().datetime({ offset: true }),
  to: z.string().datetime({ offset: true }),
  periodOpen: z.boolean(),
  partner: partnerPayInReconSide,
});

export type PartnerPayInRecon = z.infer<typeof partnerPayInReconOutput>;
export type PartnerPayInReconSide = z.infer<typeof partnerPayInReconSide>;
export type PartnerPayInReconVerdict = (typeof PARTNER_PAY_IN_RECON_VERDICTS)[number];
export type PartnerPayInLineStatus = (typeof PARTNER_PAY_IN_LINE_STATUSES)[number];

export const BANK_OPS_PARTNER_PAY_IN_RECON = defineProcedure({
  ...base,
  name: 'bank.ops.partnerPayInRecon',
  kind: 'query',
  path: 'ops.partnerPayInRecon',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {
    'bank.validation_failed': 'BAD_REQUEST',
  },
  input: z
    .object({
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
    })
    .strict(),
  output: partnerPayInReconOutput,
  samples: [
    { verdict: 'accept', input: { from: '2026-11-01T00:00:00.000Z', to: '2026-11-02T00:00:00.000Z' } },
    { verdict: 'refuse', input: { from: 'not-a-date', to: '2026-11-02T00:00:00.000Z' } },
  ],
});

const rupiahString = z.string().regex(/^\d{1,15}$/);
const rateString = z.string().regex(/^\d{1,9}\.\d\d$/);
/** The rupiah that lie ready for shops at the partner that pays them, and what a dollar is worth on a market it has no part in. Null: nobody has said, which isn't none. */
export const BANK_OPS_SHOP_RAIL = defineProcedure({
  ...base,
  name: 'bank.ops.shopRail',
  kind: 'query',
  path: 'ops.shopRail',
  access: { caller: 'scope', scope: 'admin:read' },
  output: z.object({
    balance: rupiahString.nullable(),
    free: rupiahString.nullable(),
    low: z.boolean().nullable(),
    readAt: z.string().nullable(),
    marketBid: rateString.nullable(),
    marketAsk: rateString.nullable(),
    marketAt: z.string().nullable(),
  }),
});
/**
 * `settledBy` and `settledWhy`: who of the staff said that it is sorted out, and why. `againBy` and `againWhy`: who said that an earlier one like it
 * wasn't, which raised this one; their names are null while identity doesn't answer. `says` names the payment by its shop, its amounts and its time, and
 * `payment` is its number. `todo`: null once it is over. `ends`: `settle` while somebody has to say so, `open` where they can take it back, `none` where it ends by itself,
 * `answer` where the partner says nothing about a refund and somebody has to look in its statement.
 */
const shopAlarm = z.object({
  id: z.string(),
  kind: z.string(),
  says: z.string(),
  payment: z.string().nullable(),
  todo: z.string().nullable(),
  at: z.string(),
  endedAt: z.string().nullable(),
  settledBy: z.string().nullable(),
  settledByName: z.string().nullable(),
  settledWhy: z.string().nullable(),
  againBy: z.string().nullable(),
  againByName: z.string().nullable(),
  againWhy: z.string().nullable(),
  ends: z.enum(['settle', 'open', 'answer', 'none']),
});
/** Everything about paying shops that somebody has to look at. What still holds comes first. */
export const BANK_OPS_SHOP_ALARMS = defineProcedure({
  ...base,
  name: 'bank.ops.shopAlarms',
  kind: 'query',
  path: 'ops.shopAlarms',
  access: { caller: 'scope', scope: 'admin:read' },
  output: z.array(shopAlarm),
});
/**
 * Somebody of the staff has sorted out what no machine sees the end of, or takes that back (`settled: false`), and then it rings again. It moves no
 * money and changes nothing in the comparison of the books. Gives the alarm as it stands now.
 *
 * `gave`: only for an alarm that `ends` with `answer`. Whether the shop's refund stands in the partner's own statement. It counts once, like the
 * partner's own answer, and can't be taken back: if it does, the customer gets those dollars, unless they have them already.
 */
export const BANK_OPS_SETTLE_SHOP_ALARM = defineProcedure({
  ...base,
  name: 'bank.ops.settleShopAlarm',
  kind: 'mutation',
  path: 'ops.settleShopAlarm',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: { 'bank.shop_alarm_not_found': 'NOT_FOUND', 'bank.shop_alarm_ends_itself': 'CONFLICT', 'bank.shop_refund_unclear': 'CONFLICT' },
  input: z.object({
    id: z.string().regex(/^\d{1,18}$/),
    settled: z.boolean(),
    gave: z.boolean().optional(),
    reason: z.string().trim().min(12).max(500),
  }),
  output: shopAlarm,
  samples: [
    { verdict: 'accept', input: { id: '7', settled: true, reason: 'The partner has its dollars.' } },
    { verdict: 'accept', input: { id: '7', settled: true, gave: false, reason: 'Not in its statement of 2 January.' } },
    { verdict: 'refuse', input: { id: '7', settled: true, reason: 'paid' } },
  ],
});

/** The partner's statement beside our book, a day in Jakarta at a time. `closed`: it is over and every rupiah is explained. */
export const BANK_OPS_SHOP_DAYS = defineProcedure({
  ...base,
  name: 'bank.ops.shopDays',
  kind: 'query',
  path: 'ops.shopDays',
  access: { caller: 'scope', scope: 'admin:read' },
  output: z.array(
    z.object({
      day: z.string(),
      state: z.enum(['running', 'open', 'closed']),
      unexplained: rupiahString,
      /** Payments that the partner took back a few minutes ago and that our book doesn't have yet. It follows by itself, so no alarm rings. */
      waiting: rupiahString,
      payments: z.number().int().nonnegative(),
      paid: rupiahString,
      refunded: rupiahString,
      /** What was left of payments that the partner took back. */
      reversed: rupiahString,
      balance: rupiahString,
      checkedAt: z.string(),
      closedAt: z.string().nullable(),
    }),
  ),
});

const dollarString = z.string().regex(/^-?\d+\.\d\d$/);
/**
 * What every payment at a shop, refund and first bill was made of. What went back is below zero. Our dollars lie at the bank that holds Spending, our
 * rupiah at the partner that pays shops. `asked`: the guest had paid another way, so the shop still has to give it back. `bookedAt` null beside a part
 * of ours: the ledger hasn't said yet that it has it. `returned_guest`: what the shop gave for a new guest goes back, because the whole payment did.
 */
export const BANK_OPS_SHOP_MONEY = defineProcedure({
  ...base,
  name: 'bank.ops.shopMoney',
  kind: 'query',
  path: 'ops.shopMoney',
  access: { caller: 'scope', scope: 'admin:read' },
  output: z.array(
    z.object({
      id: z.string(),
      payment: z.string(),
      what: z.enum(['sale', 'refund', 'returned', 'elsewhere', 'new_guest', 'returned_guest']),
      at: z.string(),
      guest: dollarString,
      shop: z.string().regex(/^-?\d+$/),
      partner: dollarString,
      asked: dollarString,
      ours: dollarString,
      oursRupiah: z.string().regex(/^-?\d{1,15}$/),
      bookedAt: z.string().nullable(),
    }),
  ),
});

export const BANK_OPS_TRANSFER_DETAIL = defineProcedure({
  ...base,
  name: 'bank.ops.transferDetail',
  kind: 'query',
  path: 'ops.transferDetail',
  access: { caller: 'scope', scope: 'admin:compliance' },
  input: z.object({ id: z.string() }),
  output: z.object({
    id: z.string(),
    kind: z.enum(['standing_order', 'one_off']),
    senderUserId: z.string(),
    receiverUserId: z.string(),
    amount: amountString,
    assetId: assetIdSchema,
    status: z.string(),
    rejectionCode: z.string().nullable(),
    reason: z.string().nullable(),
    ledgerTxId: z.string().nullable(),
    scheduleId: z.string().nullable(),
    occurrence: z.number().int().nullable(),
    attemptedAt: z.string(),
    settledAt: z.string().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { id: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});
