import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { jobOutput, lineTotalOutput, requestInput, STATEMENT_REPORTS, statementOutput } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;

export const BANK_STATEMENTS_EXPORT = defineProcedure({
  ...base,
  name: 'bank.statements.export',
  kind: 'query',
  path: 'statements.export',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
      assetId: assetIdSchema.min(1).max(16).optional(),
      spaceId: z.string().guid().optional(),
      format: z.enum(['csv', 'pdf']),
      report: z.enum(STATEMENT_REPORTS).optional(),
    })
    .strict(),
  output: statementOutput,
  samples: [
    { verdict: 'accept', input: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z', format: 'csv' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_STATEMENTS_JOBS_CREATE = defineProcedure({
  ...base,
  name: 'bank.statements.jobs.create',
  kind: 'mutation',
  path: 'statements.jobs.create',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: requestInput,
  output: jobOutput,
  samples: [
    { verdict: 'accept', input: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z', format: 'csv' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_STATEMENTS_JOBS_LIST = defineProcedure({
  ...base,
  name: 'bank.statements.jobs.list',
  kind: 'query',
  path: 'statements.jobs.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: NO_INPUT,
  output: z.object({ enabled: z.boolean(), items: z.array(jobOutput) }),
  samples: [{ verdict: 'accept' }],
});

export const BANK_STATEMENTS_JOBS_DOWNLOAD = defineProcedure({
  ...base,
  name: 'bank.statements.jobs.download',
  kind: 'query',
  path: 'statements.jobs.download',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ id: z.string().guid() }).strict(),
  output: statementOutput,
  samples: [
    { verdict: 'accept', input: { id: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_STATEMENTS_LETTERS_REQUEST = defineProcedure({
  ...base,
  name: 'bank.statements.letters.request',
  kind: 'mutation',
  path: 'statements.letters.request',
  access: { caller: 'scope', scope: 'bank:write', module: 'bank' },
  refusals: {},
  input: z.object({ kind: z.enum(['ownership', 'balance']) }).strict(),
  output: z.object({ id: z.string() }),
  samples: [
    { verdict: 'accept', input: { kind: 'ownership' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_STATEMENTS_TAX_LIST = defineProcedure({
  ...base,
  name: 'bank.statements.tax.list',
  kind: 'query',
  path: 'statements.tax.list',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z.object({ year: z.number().int().min(1970).max(2200) }).strict(),
  output: z.object({ items: z.array(z.object({ id: z.string() })) }),
  samples: [
    { verdict: 'accept', input: { year: 1970 } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const BANK_STATEMENTS_TOTALS = defineProcedure({
  ...base,
  name: 'bank.statements.totals',
  kind: 'query',
  path: 'statements.totals',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  refusals: {},
  input: z
    .object({
      from: z.string().datetime({ offset: true }),
      to: z.string().datetime({ offset: true }),
      assetId: assetIdSchema.min(1).max(16).optional(),
    })
    .strict(),
  output: z.object({ totals: z.array(lineTotalOutput), lines: z.number().int().nonnegative() }),
  samples: [
    { verdict: 'accept', input: { from: '2026-01-01T00:00:00.000Z', to: '2026-01-01T00:00:00.000Z' } },
    { verdict: 'refuse', input: 42 },
  ],
});
