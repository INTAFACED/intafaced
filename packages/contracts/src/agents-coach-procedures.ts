import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { COACH_REFUSAL_CODES } from './agents-call-schemas.js';
import { assetIdSchema } from './asset-id.js';
import { journalAfterLossSchema } from './trade-journal-procedures.js';

const base = { service: 'svc-agents', module: 'agents', transport: 'trpc' } as const;

export const AGENTS_COACH_SESSION = defineProcedure({
  ...base,
  name: 'agents.coach.session',
  kind: 'query',
  path: 'coach.session',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents' },
  refusals: {},
  input: z.object({
    ask: z.string().max(2000).optional(),
    requestedSlug: z.string().min(1).max(128).optional(),
    includePositions: z.boolean().optional(),
    asAdvice: z.boolean().optional(),
  }),
  output: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('refuse'),
      reason: z.enum(['curriculum_empty', 'library_import_pending', 'invented_library', 'positions_not_decided', 'advice_forbidden']),
      kind: z.literal('not_advice'),
      isAdvice: z.literal(false),
      positionsReferenced: z.literal(false),
      licensedLibraryImported: z.boolean(),
      inventedLibrary: z.literal(false),
      citedCount: z.literal(0),
      userMessageKey: z.literal('agents.error.capability_unavailable'),
    }),
    z.object({
      status: z.literal('grounded'),
      kind: z.literal('citation'),
      isAdvice: z.literal(false),
      positionsReferenced: z.literal(false),
      licensedLibraryImported: z.boolean(),
      inventedLibrary: z.literal(false),
      citedCount: z.number().int(),
      citations: z.array(z.object({ slug: z.string(), title: z.string() })),
      userMessageKey: z.literal('agents.error.capability_unavailable'),
    }),
  ]),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const AGENTS_COACH_RUN_SESSION = defineProcedure({
  ...base,
  name: 'agents.coach.runSession',
  kind: 'mutation',
  path: 'coach.runSession',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents', person: true, check: 'coachRun' },
  refusals: {},
  input: z.object({
    question: z.string().trim().min(1).max(2000),
    lessonSlug: z
      .string()
      .regex(/^[a-z0-9-]{1,128}$/)
      .optional(),
    requestId: z.string().regex(/^[A-Za-z0-9:_-]{8,200}$/),
  }),
  output: z.discriminatedUnion('status', [
    z.object({
      status: z.literal('answered'),
      answer: z.string(),
      citations: z.array(z.object({ slug: z.string(), title: z.string() })).min(1),
      nextLesson: z.object({ slug: z.string(), title: z.string() }).nullable(),
      engine: z.enum(['sandbox', 'live', 'unknown']),
      sessionId: z.string().guid(),
      runKey: z.string(),
      assetId: assetIdSchema,
      charge: z.discriminatedUnion('state', [
        z.object({ state: z.literal('settled'), billedAmount: z.string() }),
        z.object({ state: z.literal('unpaid'), code: z.string() }),
      ]),
      replayed: z.boolean(),
    }),
    z.object({ status: z.literal('not_covered'), citations: z.array(z.never()).length(0) }),
    z.object({
      status: z.literal('refused'),
      code: z.enum(COACH_REFUSAL_CODES),
    }),
  ]),
  samples: [
    {
      verdict: 'accept',
      input: { question: 'What does risk first mean?', lessonSlug: 'foundations-risk-first', requestId: 'coach:db:0001' },
    },
    { verdict: 'refuse', input: 42 },
  ],
});

/** Why the Coach could not read the person's own journal (J-portfolio-19 #7): nothing was run or charged. */
export const COACH_JOURNAL_REFUSAL_CODES = [
  'agents.coach_journal_unavailable',
  'agents.coach_journal_not_own',
  'agents.coach_journal_forbidden',
] as const;

const chargeSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('settled'), billedAmount: z.string() }),
  z.object({ state: z.literal('unpaid'), code: z.string() }),
]);

/**
 * The Coach asked from Journal (J-portfolio-19 #7): it reads the person's own journal in svc-trade for the trades they
 * opened after a losing close and answers over them, metered as every Coach run is. It never makes a buy or sell call.
 */
export const AGENTS_COACH_JOURNAL = defineProcedure({
  ...base,
  name: 'agents.coach.journal',
  kind: 'mutation',
  path: 'coach.journal',
  access: { caller: 'scope', scope: 'agents:read', module: 'agents', person: true, check: 'coachRun' },
  refusals: {},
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
