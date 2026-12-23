import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { lineTotalOutput, STATEMENT_REPORTS, statementOutput } from './bank-call-schemas.js';
import { assetIdSchema } from './asset-id.js';

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc', refusals: {} } as const;

export const BANK_STATEMENTS_EXPORT = defineProcedure({
  ...base,
  name: 'bank.statements.export',
  kind: 'query',
  path: 'statements.export',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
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

export const BANK_STATEMENTS_TOTALS = defineProcedure({
  ...base,
  name: 'bank.statements.totals',
  kind: 'query',
  path: 'statements.totals',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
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
