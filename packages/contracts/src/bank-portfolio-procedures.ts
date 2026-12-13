import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { bankHoldingsChangeSchema, bankValueOverTimeInputSchema, bankValueOverTimeSchema } from './bank-value-history.js';
import { allocationOutput, balanceBreakdownOutput, balanceEntriesOutput, portfolioSummaryOutput } from './bank-call-schemas.js';
import { BALANCE_ENTRIES_DEFAULT_LIMIT, BALANCE_ENTRIES_MAX_LIMIT } from './bank-ops-procedures.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_PORTFOLIO_ALLOCATION = defineProcedure({
  ...base,
  name: 'bank.portfolio.allocation',
  kind: 'query',
  path: 'portfolio.allocation',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: allocationOutput,
  samples: [{ verdict: 'accept' }],
});

export const BANK_PORTFOLIO_BALANCE_ENTRIES = defineProcedure({
  ...base,
  name: 'bank.portfolio.balanceEntries',
  kind: 'query',
  path: 'portfolio.balanceEntries',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      assetId: assetIdSchema.min(1).max(16),
      accountId: z.union([z.literal('main'), z.string().guid()]).optional(),
      cursor: z.string().min(1).max(16).optional(),
      limit: z.number().int().min(1).max(BALANCE_ENTRIES_MAX_LIMIT).default(BALANCE_ENTRIES_DEFAULT_LIMIT),
    })
    .strict(),
  output: balanceEntriesOutput,
  samples: [
    { verdict: 'accept', input: { assetId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PORTFOLIO_HOLDINGS_CHANGE = defineProcedure({
  ...base,
  name: 'bank.portfolio.holdingsChange',
  kind: 'query',
  path: 'portfolio.holdingsChange',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: bankValueOverTimeInputSchema,
  output: bankHoldingsChangeSchema,
  samples: [
    { verdict: 'accept', input: { from: '2026-01-01T00:00:00.000Z' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PORTFOLIO_VALUE_OVER_TIME = defineProcedure({
  ...base,
  name: 'bank.portfolio.valueOverTime',
  kind: 'query',
  path: 'portfolio.valueOverTime',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: bankValueOverTimeInputSchema,
  output: bankValueOverTimeSchema,
  samples: [
    { verdict: 'accept', input: { from: '2026-01-01T00:00:00.000Z' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PORTFOLIO_SUMMARY = defineProcedure({
  ...base,
  name: 'bank.portfolio.summary',
  kind: 'query',
  path: 'portfolio.summary',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      assetId: assetIdSchema.min(1).max(16).optional(),
      valueIn: z.enum(['usd', 'btc']).optional(),
      displayCurrency: z.string().min(2).max(8).optional(),
      scope: z.string().min(1).max(64).optional(),
    })
    .optional(),
  output: portfolioSummaryOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_PORTFOLIO_BALANCE_BREAKDOWN = defineProcedure({
  ...base,
  name: 'bank.portfolio.balanceBreakdown',
  kind: 'query',
  path: 'portfolio.balanceBreakdown',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      scope: z.enum(['all', 'main']).optional(),
      accountId: z.union([z.literal('main'), z.string().guid()]).optional(),
      assetId: assetIdSchema.min(1).max(16).optional(),
    })
    .strict()
    .optional(),
  output: balanceBreakdownOutput,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});
