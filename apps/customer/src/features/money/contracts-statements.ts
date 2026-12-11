import { z } from 'zod';
import { signedDecimalSchema } from '../../shared/money';

const lineTotalSchema = z.object({ asset: z.string(), net: signedDecimalSchema, lines: z.number().int().nonnegative() });
export type LineTotal = z.infer<typeof lineTotalSchema>;
const statementJobSchema = z.object({
  id: z.string(),
  report: z.enum(['statement', 'ledger', 'trades']),
  format: z.enum(['csv', 'pdf']),
  from: z.string(),
  to: z.string(),
  state: z.enum(['queued', 'rendering', 'ready', 'failed']),
  attempts: z.number().int().nonnegative(),
  createdAt: z.string(),
  filename: z.string().nullable(),
  sha256: z.string().nullable(),
  rowCount: z.number().int().nonnegative().nullable(),
  errorCode: z.string().nullable(),
});
export type StatementJob = z.infer<typeof statementJobSchema>;
