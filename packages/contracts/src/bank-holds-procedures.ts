import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const ruleView = z.object({
  strangers: z.enum(['pay_in', 'hold']),
  holdDays: z.number().int().min(1).max(365).nullable(),
});

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const holdView = z.object({
  transferId: z.string(),
  state: z.enum(['placing', 'held', 'releasing', 'released', 'returning', 'returned', 'lapsed']),
  reasonClass: z.literal('stranger'),
  amount: amountString,
  assetId: assetIdSchema,
  fromHandle: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.string(),
  releaseAt: z.string(),
  decidedAt: z.string().nullable(),
});

export const transferIdInput = z.object({ transferId: z.string().min(8).max(64) }).strict();

export const BANK_HOLDS_RULE = defineProcedure({
  ...base,
  name: 'bank.holds.rule',
  kind: 'query',
  path: 'holds.rule',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: ruleView,
  samples: [{ verdict: 'accept' }],
});

export const BANK_HOLDS_SET_RULE = defineProcedure({
  ...base,
  name: 'bank.holds.setRule',
  kind: 'mutation',
  path: 'holds.setRule',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ strangers: z.enum(['pay_in', 'hold']) }).strict(),
  output: ruleView,
  samples: [
    { verdict: 'accept', input: { strangers: 'pay_in' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_HOLDS_WAITING = defineProcedure({
  ...base,
  name: 'bank.holds.waiting',
  kind: 'query',
  path: 'holds.waiting',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.array(holdView),
  samples: [{ verdict: 'accept' }],
});

export const BANK_HOLDS_ACCEPT = defineProcedure({
  ...base,
  name: 'bank.holds.accept',
  kind: 'mutation',
  path: 'holds.accept',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: transferIdInput,
  output: holdView,
  samples: [
    { verdict: 'accept', input: { transferId: 'ethereum' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_HOLDS_DENY = defineProcedure({
  ...base,
  name: 'bank.holds.deny',
  kind: 'mutation',
  path: 'holds.deny',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: transferIdInput,
  output: holdView,
  samples: [
    { verdict: 'accept', input: { transferId: 'ethereum' } },
    { verdict: 'refuse', input: 42 },
  ],
});
