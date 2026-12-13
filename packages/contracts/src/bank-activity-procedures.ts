import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { assetIdSchema } from './asset-id.js';
import { plainWords } from './bank-call-schemas.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const ACTIVITY_MAX_LIMIT = 200;

export const ACTIVITY_DEFAULT_LIMIT = 50;

export const ACTIVITY_KINDS = [
  'deposit',
  'welcome_funds',
  'transfer_in',
  'transfer_out',
  'trade',
  'convert',
  'fee',
  'payment',
  'withdrawal',
  'space_move',
  'order_hold',
  'order_release',
  'earn',
  'staking',
  'reward',
  'other',
] as const;

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const activityListInput = z
  .object({
    limit: z.number().int().min(1).max(ACTIVITY_MAX_LIMIT).default(ACTIVITY_DEFAULT_LIMIT),
    cursor: z.string().min(1).max(16_384).optional(),
    assetId: assetIdSchema.min(1).max(16).optional(),
    kind: z.array(z.enum(ACTIVITY_KINDS)).min(1).max(ACTIVITY_KINDS.length).optional(),
    direction: z.enum(['in', 'out']).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    q: z.string().trim().min(1).max(80).optional(),
    minAmount: amountString.optional(),
    maxAmount: amountString.optional(),
    sort: z.enum(['asc', 'desc']).optional(),
    accountId: z.union([z.literal('main'), z.string().guid()]).optional(),
    year: z.number().int().min(1970).max(2200).optional(),
    taxYear: z.number().int().min(1970).max(2200).optional(),
    address: z.string().trim().min(4).max(128).optional(),
    hasNote: z.boolean().optional(),
  })
  .strict();

export const activityItem = z.object({
  id: z.string(),
  kind: z.enum(ACTIVITY_KINDS),
  direction: z.enum(['in', 'out']),
  asset: z.string(),
  amount: amountString,
  postedAt: z.string().datetime(),
  txId: z.string(),
  counterparty: z.object({ handle: z.string() }).nullable(),
  spaceName: z.string().nullable(),
  orderId: z.string().min(1).max(128).optional(),
  purchase: z.literal(true).optional(),
  note: z.string().min(1).max(140).optional(),
  reference: z.string().min(1).max(64).optional(),
  privateNote: z.string().max(500).optional(),
  reportDescription: z.string().max(500).optional(),
  dispute: z.object({ id: z.string().guid(), status: z.literal('open'), reason: z.string().max(500) }).optional(),
  address: z.string().min(1).max(256).optional(),
  heldAt: z.object({ label: z.string() }).optional(),
  fees: z.object({ fee: amountString.nullable(), networkFee: amountString.nullable() }).optional(),
});

export const activityListOutput = z.object({ items: z.array(activityItem), nextCursor: z.string().nullable() });

export const BANK_ACTIVITY_LIST = defineProcedure({
  ...base,
  name: 'bank.activity.list',
  kind: 'query',
  path: 'activity.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: activityListInput,
  output: activityListOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_ACTIVITY_TAX_EFFECTS = defineProcedure({
  ...base,
  name: 'bank.activity.taxEffects',
  kind: 'query',
  path: 'activity.taxEffects',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({}).strict(),
  output: z.object({ effects: z.record(z.string(), z.string()), label: z.literal('TEST').nullable() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_ACTIVITY_NOTES = defineProcedure({
  ...base,
  name: 'bank.activity.notes',
  kind: 'query',
  path: 'activity.notes',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({}).strict(),
  output: z.object({ notes: z.array(z.object({ id: z.string(), text: z.string() })) }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_ACTIVITY_NOTE_SET = defineProcedure({
  ...base,
  name: 'bank.activity.note.set',
  kind: 'mutation',
  path: 'activity.note.set',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z
    .object({
      id: z.string().min(1).max(512),
      text: plainWords.pipe(z.string().min(1).max(500)).optional(),
      reportDescription: plainWords.pipe(z.string().min(1).max(500)).optional(),
      commandId: z.string().min(8).max(64),
    })
    .strict()
    .refine((value) => value.text !== undefined || value.reportDescription !== undefined, {
      message: 'send a note, a report description or both (bank.activity_note_empty)',
    }),
  checks: {
    answer_holds: { at: 'input', says: 'send a note, a report description or both (bank.activity_note_empty)' },
    plain_words_holds: { at: ['input.text', 'input.reportDescription'], says: 'text has a control character' },
  },
  output: z.object({
    activityId: z.string(),
    text: z.string().nullable(),
    reportDescription: z.string().nullable(),
    updatedAt: z.string().datetime(),
  }),
  samples: [
    { verdict: 'accept', input: { id: 'line-00000001', reportDescription: 'TEST office rent', commandId: 'cmd-00000001' } },
    { verdict: 'refuse', input: 42 },
    { verdict: 'refuse', by: 'answer_holds', input: { id: 'line-00000001', commandId: 'cmd-00000001' } },
    {
      verdict: 'refuse',
      by: 'plain_words_holds',
      input: { id: 'line-00000001', reportDescription: 'TEST office rent', commandId: 'cmd-00000001', text: 'x\ny' },
    },
  ],
});
