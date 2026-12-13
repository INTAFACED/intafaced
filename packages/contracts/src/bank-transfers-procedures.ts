import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { amountString } from './bank-earn-procedures.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const SEND_REVIEW_REASONS = ['amount_over_review_line'] as const;

export const heldSendOutput = z.object({
  transferId: z.string(),
  status: z.enum(['in_review', 'released', 'rejected']),
  reasonClass: z.enum(SEND_REVIEW_REASONS),
  amount: amountString,
  assetId: assetIdSchema,
  note: z.string().nullable(),
  reference: z.string().nullable(),
  requestId: z.string().guid().nullable(),
  toHandle: z.string().nullable(),
  ledgerTxId: z.string().nullable(),
  createdAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable(),
});

export const BANK_TRANSFERS_EXECUTIONS = defineProcedure({
  ...base,
  name: 'bank.transfers.executions',
  kind: 'query',
  path: 'transfers.executions',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({
    scheduleId: z.string().guid(),
    limit: z.number().int().min(1).max(200).optional(),
  }),
  output: z.array(
    z.object({
      occurrence: z.number().int(),
      amount: amountString,
      status: z.string(),
      ledgerTxId: z.string().nullable(),
      partnerMoveId: z.string().nullable(),
      rejectionCode: z.string().nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: { scheduleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_LIST_SCHEDULES = defineProcedure({
  ...base,
  name: 'bank.transfers.listSchedules',
  kind: 'query',
  path: 'transfers.listSchedules',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      limit: z.number().int().min(1).max(200).optional(),
      toSpaceId: z.string().guid().optional(),
    })
    .optional(),
  output: z.array(
    z.object({
      id: z.string(),
      assetId: assetIdSchema,
      amount: amountString,
      cadence: z.string(),
      startsAt: z.string(),
      endsAt: z.string().nullable(),
      nextRunAt: z.string(),
      status: z.string(),
      revision: z.number().int(),
      fromSpaceId: z.string(),
      toSpaceId: z.string().nullable(),
    }),
  ),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_QUOTE = defineProcedure({
  ...base,
  name: 'bank.transfers.quote',
  kind: 'query',
  path: 'transfers.quote',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ assetId: assetIdSchema.min(1).max(16), amount: amountString }),
  output: z.object({
    assetId: assetIdSchema,
    amount: amountString,
    perTransferLimit: amountString,
    dailyLimit: amountString,
    spentToday: amountString,
    remainingToday: amountString,
    fee: amountString,
    feeBlocker: z.string().nullable(),
    networkFee: amountString.nullable().optional(),
    withinPerTransfer: z.boolean(),
    withinDaily: z.boolean(),
  }),
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC', amount: '1' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_HELD = defineProcedure({
  ...base,
  name: 'bank.transfers.held',
  kind: 'query',
  path: 'transfers.held',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ transferId: z.string().min(8).max(64) }),
  output: heldSendOutput,
  samples: [
    { verdict: 'accept', input: { transferId: 'ethereum' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_SENT = defineProcedure({
  ...base,
  name: 'bank.transfers.sent',
  kind: 'query',
  path: 'transfers.sent',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ transferId: z.string().min(8).max(64) }),
  output: z.object({
    transferId: z.string(),
    status: z.enum(['confirming', 'completed']),
    amount: amountString,
    assetId: assetIdSchema,
    note: z.string().nullable(),
    toHandle: z.string().nullable(),
    partnerMove: z.object({ id: z.string(), label: z.string() }).nullable(),
    ledgerTxId: z.string().nullable(),
    createdAt: z.string().datetime(),
    postedAt: z.string().datetime().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { transferId: 'ethereum' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_TO_USER = defineProcedure({
  ...base,
  name: 'bank.transfers.toUser',
  kind: 'mutation',
  path: 'transfers.toUser',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({
    transferId: z.string().min(8).max(64),
    fromSpaceId: z.string().guid(),
    toUserId: z.string().min(1).max(64),
    amount: amountString,
    note: z.string().max(140).optional(),
    reference: z.string().max(64).optional(),
    requestId: z.string().guid().optional(),
    stepUpApprovalId: stepUpApprovalField,
  }),
  output: z.object({
    ledgerTxId: z.string().nullable(),
    partnerMove: z.object({ id: z.string(), label: z.string() }).nullable(),
    amount: amountString,
    note: z.string().nullable(),
    reference: z.string().nullable(),
    requestId: z.string().guid().nullable(),
  }),
  samples: [
    {
      verdict: 'accept',
      input: { transferId: 'ethereum', fromSpaceId: '11111111-1111-4111-8111-111111111111', toUserId: 'USDC', amount: '1' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_CANCEL = defineProcedure({
  ...base,
  name: 'bank.transfers.cancel',
  kind: 'mutation',
  path: 'transfers.cancel',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ scheduleId: z.string().guid() }),
  output: z.object({ cancelled: z.literal(true) }),
  samples: [
    { verdict: 'accept', input: { scheduleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_RESUME = defineProcedure({
  ...base,
  name: 'bank.transfers.resume',
  kind: 'mutation',
  path: 'transfers.resume',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ scheduleId: z.string().guid() }),
  output: z.object({
    status: z.string(),
    nextRunAt: z.string(),
    skipped: z.array(z.number().int()),
  }),
  samples: [
    { verdict: 'accept', input: { scheduleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_TRANSFERS_PAUSE = defineProcedure({
  ...base,
  name: 'bank.transfers.pause',
  kind: 'mutation',
  path: 'transfers.pause',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ scheduleId: z.string().guid() }),
  output: z.object({ status: z.string(), nextRunAt: z.string() }),
  samples: [
    { verdict: 'accept', input: { scheduleId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});
