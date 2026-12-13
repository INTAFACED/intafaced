import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const REMINDER_LEAD_HOURS = [24, 48, 72, 168] as const;

export const leadHours = z.literal(REMINDER_LEAD_HOURS);

export const reminderView = z.object({
  ruleKey: z.string(),
  leadHours: leadHours.nullable(),
  revision: z.number().int(),
  updatedAt: z.string(),
});

export const amountString = z.string().regex(/^\d+(\.\d{1,18})?$/);

export const RULE_TERMS_UNSET = 'bank.rule_terms_unset';

export const BANK_RULES_SET_REMINDER = defineProcedure({
  ...base,
  name: 'bank.rules.setReminder',
  kind: 'mutation',
  path: 'rules.setReminder',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z
    .object({
      leadHours: leadHours.nullable(),
      expectedRevision: z.number().int().min(0),
      clientRequestId: z.string().min(1).max(128),
    })
    .strict(),
  output: reminderView,
  samples: [
    { verdict: 'accept', input: { leadHours: 24, expectedRevision: 0, clientRequestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RULES_CREATE_MONEY_RULE = defineProcedure({
  ...base,
  name: 'bank.rules.createMoneyRule',
  kind: 'mutation',
  path: 'rules.createMoneyRule',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z
    .object({
      name: z.string().trim().min(1).max(60),
      fromSpaceId: z.string().uuid(),
      toSpaceId: z.string().uuid(),
      trigger: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('date'), cadence: z.enum(['daily', 'weekly', 'monthly']) }).strict(),
        z.object({ kind: z.literal('balance'), above: amountString }).strict(),
      ]),
      amount: amountString,
      clientRequestId: z.string().min(1).max(128),
    })
    .strict(),
  output: z.never(),
  samples: [
    {
      verdict: 'accept',
      input: {
        name: 'USDC',
        fromSpaceId: '11111111-1111-4111-8111-111111111111',
        toSpaceId: '11111111-1111-4111-8111-111111111111',
        trigger: { kind: 'date', cadence: 'daily' },
        amount: '1',
        clientRequestId: 'USDC',
      },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_RULES_GET = defineProcedure({
  ...base,
  name: 'bank.rules.get',
  kind: 'query',
  path: 'rules.get',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({
    reminder: reminderView.nullable(),
    leadChoices: z.array(z.number().int()),
    moneyRules: z.object({ state: z.literal('not_set'), code: z.literal(RULE_TERMS_UNSET) }),
  }),
  samples: [{ verdict: 'accept' }],
});
