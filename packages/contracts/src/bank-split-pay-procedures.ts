import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/);
const signed = z.string().regex(/^-?\d+(\.\d{1,18})?$/);
const userId = z.string().guid();
const idempotencyKey = z.string().min(8).max(64);
const assetId = z.string().min(1).max(16);
const note = z.string().max(140).optional();
const limit = z.number().int().min(1).max(100);
const mode = z.enum(['even', 'exact']);
const parts = z
  .array(z.object({ userId, amount: amount.optional() }).strict())
  .min(2)
  .max(50);

const STATUS = {
  'bank.split_terms_unset': 'PRECONDITION_FAILED',
  'bank.split_too_many_people': 'BAD_REQUEST',
  'bank.split_over_limit': 'BAD_REQUEST',
  'bank.split_parts_invalid': 'BAD_REQUEST',
  'bank.split_parts_mismatch': 'BAD_REQUEST',
  'bank.split_part_zero': 'BAD_REQUEST',
  'bank.split_person_repeated': 'BAD_REQUEST',
  'bank.split_person_unknown': 'NOT_FOUND',
  'bank.split_conflict': 'CONFLICT',
  'bank.split_not_found': 'NOT_FOUND',
  'bank.split_source_not_found': 'NOT_FOUND',
  'bank.split_source_unsettled': 'CONFLICT',
  'bank.split_source_mismatch': 'BAD_REQUEST',
  'bank.split_source_used': 'CONFLICT',
  'bank.pay_group_not_found': 'NOT_FOUND',
  'bank.pay_group_name_invalid': 'BAD_REQUEST',
  'bank.pay_group_conflict': 'CONFLICT',
  'bank.pay_group_not_member': 'BAD_REQUEST',
  'bank.pay_group_full': 'CONFLICT',
  'bank.pay_group_balance_open': 'CONFLICT',
  'bank.pay_group_expense_conflict': 'CONFLICT',
  'bank.personal_note_invalid': 'BAD_REQUEST',
  'bank.personal_request_expired': 'CONFLICT',
  'bank.party_handles_unset': 'PRECONDITION_FAILED',
  'bank.party_handles_unavailable': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const CUT = [
  'bank.split_parts_invalid',
  'bank.split_parts_mismatch',
  'bank.split_part_zero',
  'bank.split_person_repeated',
  'bank.split_terms_unset',
  'bank.split_too_many_people',
  'bank.split_over_limit',
  'bank.personal_note_invalid',
] as const;
const NAMES = ['bank.split_person_unknown', 'bank.party_handles_unset', 'bank.party_handles_unavailable'] as const;

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'bank:read', module: 'bank' } as const;
const WRITE = { caller: 'scope', scope: 'bank:write', module: 'bank' } as const;
const ADA = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const SPLIT_ID = 'b3a7c1e2-4d5f-4a6b-8c9d-0e1f2a3b4c5d';
const GROUP_ID = 'c4b8d2f3-5e6a-4b7c-9d0e-1f2a3b4c5d6e';

export const billSplitSchema = z.object({
  splitId: z.string().guid(),
  payeeUserId: z.string(),
  assetId: assetIdSchema,
  total: amount,
  mode,
  note: z.string().nullable(),
  expiresAt: z.string().datetime(),
  source: z.object({ kind: z.enum(['card', 'transfer']), id: z.string() }).nullable(),
  createdAt: z.string().datetime(),
  collected: amount,
  outstanding: amount,
  parts: z.array(
    z.object({
      position: z.number().int().min(0),
      userId: z.string(),
      handle: z.string().nullable(),
      amount,
      own: z.boolean(),
      requestId: z.string().guid().nullable(),
      requestStatus: z.enum(['open', 'paid', 'declined', 'cancelled', 'expired']).nullable(),
      refusal: z.string().nullable(),
    }),
  ),
});
export type BillSplit = z.output<typeof billSplitSchema>;

export const BANK_BILL_SPLIT_CREATE = defineProcedure({
  ...base,
  name: 'bank.billSplit.create',
  kind: 'mutation',
  path: 'billSplit.create',
  access: WRITE,
  refusals: refuse(
    ...CUT,
    ...NAMES,
    'bank.personal_request_expired',
    'bank.split_conflict',
    'bank.split_source_not_found',
    'bank.split_source_unsettled',
    'bank.split_source_mismatch',
    'bank.split_source_used',
  ),
  input: z
    .object({
      idempotencyKey,
      assetId,
      total: amount,
      mode,
      parts,
      note,
      expiresAt: z.string().datetime({ offset: true }),
      source: z
        .object({ kind: z.enum(['card', 'transfer']), id: z.string().min(1).max(64) })
        .strict()
        .optional(),
    })
    .strict(),
  output: billSplitSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        idempotencyKey: 'dinner-2026-12-20',
        assetId: 'USDT',
        total: '30.00',
        mode: 'even',
        parts: [{ userId: ADA }, { userId: BOB }],
        expiresAt: '2099-01-01T00:00:00Z',
      },
    },
    {
      verdict: 'accept',
      input: {
        idempotencyKey: 'taxi-2026-12-20',
        assetId: 'USDT',
        total: '12.5',
        mode: 'exact',
        parts: [
          { userId: ADA, amount: '10' },
          { userId: BOB, amount: '2.5' },
        ],
        expiresAt: '2099-01-01T00:00:00Z',
        source: { kind: 'card', id: SPLIT_ID },
      },
    },
    {
      verdict: 'refuse',
      input: {
        idempotencyKey: 'dinner-2026-12-20',
        assetId: 'USDT',
        total: '-1',
        mode: 'even',
        parts: [{ userId: ADA }, { userId: BOB }],
        expiresAt: '2099-01-01T00:00:00Z',
      },
    },
    {
      verdict: 'refuse',
      input: {
        idempotencyKey: 'dinner-2026-12-20',
        assetId: 'USDT',
        total: '30',
        mode: 'even',
        parts: [{ userId: ADA }],
        expiresAt: '2099-01-01T00:00:00Z',
      },
    },
  ],
});

export const BANK_BILL_SPLIT_GET = defineProcedure({
  ...base,
  name: 'bank.billSplit.get',
  kind: 'query',
  path: 'billSplit.get',
  access: READ,
  refusals: refuse('bank.split_not_found'),
  input: z.object({ splitId: z.string().guid() }).strict(),
  output: billSplitSchema,
  samples: [
    { verdict: 'accept', input: { splitId: SPLIT_ID } },
    { verdict: 'refuse', input: { splitId: 'not-a-split' } },
  ],
});

export const BANK_BILL_SPLIT_LIST = defineProcedure({
  ...base,
  name: 'bank.billSplit.list',
  kind: 'query',
  path: 'billSplit.list',
  access: READ,
  refusals: {},
  input: z.object({ limit }).strict(),
  output: z.object({ splits: z.array(billSplitSchema) }),
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 0 } },
  ],
});

const memberSchema = z.object({
  userId: z.string(),
  handle: z.string().nullable(),
  joinedAt: z.string().datetime(),
  left: z.boolean(),
});

export const payGroupSchema = z.object({
  groupId: z.string().guid(),
  name: z.string(),
  assetId: assetIdSchema,
  createdBy: z.string(),
  createdAt: z.string().datetime(),
  members: z.array(memberSchema),
});
export type PayGroup = z.output<typeof payGroupSchema>;

export const payGroupExpenseSchema = z.object({
  expenseId: z.string().guid(),
  groupId: z.string().guid(),
  paidByUserId: z.string(),
  amount,
  mode,
  note: z.string().nullable(),
  createdBy: z.string(),
  createdAt: z.string().datetime(),
  parts: z.array(z.object({ userId: z.string(), amount })),
});
export type PayGroupExpense = z.output<typeof payGroupExpenseSchema>;

export const payGroupBalancesSchema = z.object({
  groupId: z.string().guid(),
  assetId: assetIdSchema,
  settled: z.boolean(),
  members: z.array(
    z.object({
      userId: z.string(),
      handle: z.string().nullable(),
      left: z.boolean(),
      paid: amount,
      owed: amount,
      sent: amount,
      received: amount,
      balance: signed,
    }),
  ),
  plan: z.array(
    z.object({
      fromUserId: z.string(),
      fromHandle: z.string().nullable(),
      toUserId: z.string(),
      toHandle: z.string().nullable(),
      amount,
    }),
  ),
  mine: z.array(
    z.object({
      toUserId: z.string(),
      toHandle: z.string().nullable(),
      amount,
      reference: z.string(),
      transferId: z.string(),
    }),
  ),
});
export type PayGroupBalances = z.output<typeof payGroupBalancesSchema>;

const byGroup = z.object({ groupId: z.string().guid() }).strict();

export const BANK_PAY_GROUP_CREATE = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.create',
  kind: 'mutation',
  path: 'paymentGroup.create',
  access: WRITE,
  refusals: refuse(
    ...NAMES,
    'bank.pay_group_name_invalid',
    'bank.pay_group_conflict',
    'bank.split_terms_unset',
    'bank.split_too_many_people',
  ),
  input: z
    .object({
      idempotencyKey,
      name: z.string().min(1).max(60),
      assetId,
      memberUserIds: z.array(userId).max(50),
    })
    .strict(),
  output: payGroupSchema,
  samples: [
    {
      verdict: 'accept',
      input: { idempotencyKey: 'group-flat-share', name: 'Flat', assetId: 'USDT', memberUserIds: [BOB] },
    },
    { verdict: 'refuse', input: { idempotencyKey: 'group-flat-share', name: '', assetId: 'USDT', memberUserIds: [] } },
  ],
});

export const BANK_PAY_GROUP_GET = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.get',
  kind: 'query',
  path: 'paymentGroup.get',
  access: READ,
  refusals: refuse('bank.pay_group_not_found'),
  input: byGroup,
  output: payGroupSchema,
  samples: [
    { verdict: 'accept', input: { groupId: GROUP_ID } },
    { verdict: 'refuse', input: { groupId: 'flat' } },
  ],
});

export const BANK_PAY_GROUP_LIST = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.list',
  kind: 'query',
  path: 'paymentGroup.list',
  access: READ,
  refusals: {},
  input: z.object({ limit }).strict(),
  output: z.object({ groups: z.array(payGroupSchema) }),
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 101 } },
  ],
});

export const BANK_PAY_GROUP_ADD_MEMBERS = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.addMembers',
  kind: 'mutation',
  path: 'paymentGroup.addMembers',
  access: WRITE,
  refusals: refuse(...NAMES, 'bank.pay_group_not_found', 'bank.pay_group_full', 'bank.split_terms_unset'),
  input: z.object({ groupId: z.string().guid(), userIds: z.array(userId).min(1).max(50) }).strict(),
  output: payGroupSchema,
  samples: [
    { verdict: 'accept', input: { groupId: GROUP_ID, userIds: [BOB] } },
    { verdict: 'refuse', input: { groupId: GROUP_ID, userIds: [] } },
  ],
});

export const BANK_PAY_GROUP_LEAVE = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.leave',
  kind: 'mutation',
  path: 'paymentGroup.leave',
  access: WRITE,
  refusals: refuse('bank.pay_group_not_found', 'bank.pay_group_balance_open'),
  input: byGroup,
  output: payGroupSchema,
  samples: [
    { verdict: 'accept', input: { groupId: GROUP_ID } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BANK_PAY_GROUP_EXPENSE_ADD = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.expense.add',
  kind: 'mutation',
  path: 'paymentGroup.expense.add',
  access: WRITE,
  refusals: refuse(...CUT, 'bank.pay_group_not_found', 'bank.pay_group_not_member', 'bank.pay_group_expense_conflict'),
  input: z
    .object({
      groupId: z.string().guid(),
      idempotencyKey,
      paidByUserId: userId,
      amount,
      mode,
      parts,
      note,
    })
    .strict(),
  output: payGroupExpenseSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        groupId: GROUP_ID,
        idempotencyKey: 'groceries-2026-12-20',
        paidByUserId: ADA,
        amount: '45.00',
        mode: 'even',
        parts: [{ userId: ADA }, { userId: BOB }],
      },
    },
    {
      verdict: 'refuse',
      input: {
        groupId: GROUP_ID,
        idempotencyKey: 'groceries-2026-12-20',
        paidByUserId: ADA,
        amount: '45.00',
        mode: 'halves',
        parts: [{ userId: ADA }, { userId: BOB }],
      },
    },
  ],
});

export const BANK_PAY_GROUP_EXPENSE_LIST = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.expense.list',
  kind: 'query',
  path: 'paymentGroup.expense.list',
  access: READ,
  refusals: refuse('bank.pay_group_not_found'),
  input: z.object({ groupId: z.string().guid(), limit }).strict(),
  output: z.object({ expenses: z.array(payGroupExpenseSchema) }),
  samples: [
    { verdict: 'accept', input: { groupId: GROUP_ID, limit: 50 } },
    { verdict: 'refuse', input: { groupId: GROUP_ID } },
  ],
});

export const BANK_PAY_GROUP_BALANCES = defineProcedure({
  ...base,
  name: 'bank.paymentGroup.balances',
  kind: 'query',
  path: 'paymentGroup.balances',
  access: READ,
  refusals: refuse('bank.pay_group_not_found'),
  input: byGroup,
  output: payGroupBalancesSchema,
  samples: [
    { verdict: 'accept', input: { groupId: GROUP_ID } },
    { verdict: 'refuse', input: { groupId: 7 } },
  ],
});
