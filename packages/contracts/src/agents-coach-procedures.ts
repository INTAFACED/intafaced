import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { COACH_REFUSAL_CODES } from './agents-call-schemas.js';
import { assetIdSchema } from './asset-id.js';
import { journalAfterLossSchema } from './trade-journal-procedures.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc', refusals: {} } as const;

export const COACH_JOURNAL_REFUSAL_CODES = [
  'agents.coach_journal_unavailable',
  'agents.coach_journal_not_own',
  'agents.coach_journal_forbidden',
] as const;

const chargeSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('settled'), billedAmount: z.string() }),
  z.object({ state: z.literal('unpaid'), code: z.string() }),
]);

export const AGENTS_COACH_JOURNAL = defineProcedure({
  ...base,
  name: 'agents.coach.journal',
  kind: 'mutation',
  path: 'coach.journal',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents', person: true, check: 'coachRun' },
  input: z.object({
    question: z.string().trim().min(1).max(2000),
    owner: z.string().min(1).max(64),
    requestId: z.string().regex(/^[A-Za-z0-9:_-]{8,200}$/),
  }),
  output: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('answered'),
      answer: z.string(),
      journal: journalAfterLossSchema,
      engine: z.enum(['sandbox', 'live', 'unknown']),
      sessionId: z.string().guid(),
      runKey: z.string(),
      assetId: assetIdSchema,
      charge: chargeSchema,
      replayed: z.boolean(),
    }),
    z.object({
      status: z.literal('refused'),
      code: z.enum([...COACH_REFUSAL_CODES, ...COACH_JOURNAL_REFUSAL_CODES]),
    }),
  ]),
  samples: [
    {
      verdict: 'accept',
      input: {
        question: 'Why do I keep losing after a loss?',
        owner: '0x1111111111111111111111111111111111111111',
        requestId: 'coach:journal:0001',
      },
    },
    { verdict: 'refuse', input: { question: 'Why?', requestId: 'coach:journal:0001' } },
  ],
});
