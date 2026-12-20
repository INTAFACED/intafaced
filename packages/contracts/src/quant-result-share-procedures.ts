import { z } from 'zod';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';
import {
  quantPublicResultSchema,
  quantReportSchema,
  quantShareCreatedSchema,
  quantShareEmbedSchema,
  quantShareStateSchema,
} from './quant-algo.js';

const ACCESS = { caller: 'jurisdiction', module: 'quant', plane: 'fiat' } as const;

const STATUS = {
  'quant.run_not_found': 'NOT_FOUND',
  'quant.share_not_found': 'NOT_FOUND',
  'quant.database_url_unset': 'PRECONDITION_FAILED',
  'quant.database_pool_max_unset': 'PRECONDITION_FAILED',
  'quant.share_rate_unset': 'PRECONDITION_FAILED',
  'quant.share_window_unset': 'PRECONDITION_FAILED',
  'quant.share_rate_limited': 'PRECONDITION_FAILED',
  'quant.embed_origins_unset': 'PRECONDITION_FAILED',
  'quant.share_token_unset': 'BAD_REQUEST',
  'quant.share_seq_unset': 'BAD_REQUEST',
  'quant.share_seq_stale': 'BAD_REQUEST',
  'quant.params_invalid': 'BAD_REQUEST',
} as const satisfies Refusals;
type QuantRefusalCode = keyof typeof STATUS;
const refusals = (...codes: QuantRefusalCode[]): Refusals =>
  Object.freeze(Object.fromEntries(codes.map((code): [string, RefusalStatus] => [code, STATUS[code]])));
const SHARE_FIRST = [
  'quant.share_rate_unset',
  'quant.share_window_unset',
  'quant.database_url_unset',
  'quant.database_pool_max_unset',
  'quant.params_invalid',
] as const satisfies readonly QuantRefusalCode[];

const base = { service: 'svc-quant', module: 'quant', transport: 'trpc', access: ACCESS } as const;

const runId = z.string().min(1);
const accountField = { accountId: z.string().guid().optional() };
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const plain = [z.string(), z.number(), z.boolean(), z.null()] as const;
const sentSeq = z.union([z.object({}), z.array(z.union([z.object({}), ...plain])), ...plain]);

export const QUANT_BACKTEST_REPORT = defineProcedure({
  ...base,
  name: 'quant.backtest.report',
  kind: 'query',
  path: 'backtest.report',
  refusals: refusals('quant.run_not_found', 'quant.database_url_unset', 'quant.database_pool_max_unset'),
  input: z.object({ runId, ...accountField }),
  output: quantReportSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'accept', input: { runId: 'r-1', accountId: ACCOUNT } },
    { verdict: 'refuse', input: { runId: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const QUANT_RESULT_SHARE_GET = defineProcedure({
  ...base,
  name: 'quant.result.share.get',
  kind: 'query',
  path: 'result.share.get',
  refusals: refusals(...SHARE_FIRST, 'quant.run_not_found'),
  input: z.object({ runId, ...accountField }),
  output: quantShareStateSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'refuse', input: { runId: '' } },
    { verdict: 'refuse', input: { runId: 'r-1', accountId: 'not-a-uuid' } },
  ],
});

export const QUANT_RESULT_SHARE_CREATE = defineProcedure({
  ...base,
  name: 'quant.result.share.create',
  kind: 'mutation',
  path: 'result.share.create',
  refusals: refusals(...SHARE_FIRST, 'quant.run_not_found', 'quant.share_seq_unset', 'quant.share_seq_stale'),
  input: z.object({ runId, seq: sentSeq.optional(), ...accountField }),
  output: quantShareCreatedSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1', seq: 0 } },
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'accept', input: { runId: 'r-1', seq: 'five' } },
    { verdict: 'refuse', input: { runId: '', seq: 0 } },
    { verdict: 'refuse', input: { seq: 0 } },
  ],
});

export const QUANT_RESULT_SHARE_REVOKE = defineProcedure({
  ...base,
  name: 'quant.result.share.revoke',
  kind: 'mutation',
  path: 'result.share.revoke',
  refusals: refusals(...SHARE_FIRST, 'quant.run_not_found'),
  input: z.object({ runId, ...accountField }),
  output: quantShareStateSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'refuse', input: { runId: 1 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const QUANT_RESULT_SHARE_PUBLIC = defineProcedure({
  ...base,
  name: 'quant.result.share.public',
  kind: 'query',
  path: 'result.share.public',
  refusals: refusals(...SHARE_FIRST, 'quant.share_rate_limited', 'quant.share_not_found'),
  input: z.object({ token: z.string() }),
  output: quantPublicResultSchema,
  samples: [
    { verdict: 'accept', input: { token: 'placeholder-share-token' } },
    { verdict: 'accept', input: { token: '' } },
    { verdict: 'refuse', input: {} },
    { verdict: 'refuse', input: { token: 7 } },
  ],
});

/**
 * The frame snippet for a run's active share link, and the origins allowed to frame it. Only the run's owner, holding the
 * active link's token, gets it. A blank list of embed origins refuses the snippet by name and leaves the link as it is.
 */
export const QUANT_RESULT_SHARE_EMBED = defineProcedure({
  ...base,
  name: 'quant.result.share.embed',
  kind: 'mutation',
  path: 'result.share.embed',
  refusals: refusals(
    ...SHARE_FIRST,
    'quant.embed_origins_unset',
    'quant.share_token_unset',
    'quant.run_not_found',
    'quant.share_not_found',
  ),
  // Any sent value is let through, as it always was: one that is not text reads as no token and is refused by name.
  input: z.object({ runId, token: sentSeq.optional(), ...accountField }),
  output: quantShareEmbedSchema,
  samples: [
    { verdict: 'accept', input: { runId: 'r-1', token: 'placeholder-share-token' } },
    { verdict: 'accept', input: { runId: 'r-1' } },
    { verdict: 'accept', input: { runId: 'r-1', token: 7, accountId: ACCOUNT } },
    { verdict: 'accept', input: { runId: 'r-1', token: { text: 'placeholder-share-token' } } },
    { verdict: 'refuse', input: { runId: '', token: 'placeholder-share-token' } },
    { verdict: 'refuse', input: { token: 'placeholder-share-token' } },
    { verdict: 'refuse', input: { runId: 'r-1', accountId: 'not-a-uuid' } },
  ],
});

export const QUANT_RESULT_SHARE_PROCEDURES = [
  QUANT_BACKTEST_REPORT,
  QUANT_RESULT_SHARE_GET,
  QUANT_RESULT_SHARE_CREATE,
  QUANT_RESULT_SHARE_REVOKE,
  QUANT_RESULT_SHARE_PUBLIC,
  QUANT_RESULT_SHARE_EMBED,
] as const;
