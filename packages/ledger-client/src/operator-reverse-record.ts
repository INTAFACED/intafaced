import { z } from 'zod';
import { defineProcedure } from '@intafaced/contracts/procedure';

const UUID = z.string().regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/);
const LOWER_UUID = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export const operatorReverseInputSchema = z
  .object({
    originalTxId: UUID,
    ordinal: z.string().regex(/^[1-9][0-9]{0,18}$/),
    reason: z.string().min(1).max(500).regex(/\S/),
    caseRef: z.string().min(1).max(128).regex(/\S/),
  })
  .strict();

export const operatorReverseOutputSchema = z.object({
  txId: LOWER_UUID,
  idempotencyKey: z.string().regex(/^ops:reversal:[0-9a-f-]{36}:[1-9][0-9]{0,18}$/),
  postedAt: z.string(),
  reverses: LOWER_UUID,
});

export type OperatorReverseCall = z.infer<typeof operatorReverseInputSchema>;
export type OperatorReverseReceipt = z.infer<typeof operatorReverseOutputSchema>;

export const OPERATOR_REVERSE_ALREADY_REVERSED = 'ledger.reversal_already_reversed';

export const LEDGER_OPERATOR_REVERSE = defineProcedure({
  name: 'ledger.operatorReverse',
  service: 'svc-ledger',
  transport: 'http',
  method: 'POST',
  path: '/trpc/operatorReverse',
  access: { caller: 'service', callers: ['svc-ops'] },
  refusals: {
    'ledger.tx_not_found': 'NOT_FOUND',
    'ledger.invalid_entry': 'BAD_REQUEST',
    [OPERATOR_REVERSE_ALREADY_REVERSED]: 'CONFLICT',
    'ledger.reversal_final': 'CONFLICT',
    'ledger.insufficient_funds': 'BAD_REQUEST',
    'ledger.owner_identity_space': 'BAD_REQUEST',
    'ledger.unauthenticated': 'UNAUTHORIZED',
    'ledger.caller_forbidden': 'FORBIDDEN',
    'ledger.idempotency_conflict': 'CONFLICT',
    'ledger.frozen': 'PRECONDITION_FAILED',
    'ledger.custody_layer_off': 'PRECONDITION_FAILED',
    'ledger.writes_blocked_store_unavailable': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_store_disk_full': 'SERVICE_UNAVAILABLE',
    'ledger.writes_blocked_clock_skew': 'SERVICE_UNAVAILABLE',
  },
  input: operatorReverseInputSchema,
  samples: [
    {
      verdict: 'accept',
      input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '1', reason: 'LOCAL TEST wrong account', caseRef: 'case-1' },
    },
    {
      verdict: 'accept',
      input: { originalTxId: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', ordinal: '1234567890123456789', reason: 'x', caseRef: 'c' },
    },
    { verdict: 'refuse', input: { originalTxId: 'not-a-uuid', ordinal: '1', reason: 'r', caseRef: 'c' } },
    { verdict: 'refuse', input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '0', reason: 'r', caseRef: 'c' } },
    { verdict: 'refuse', input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '1.5', reason: 'r', caseRef: 'c' } },
    { verdict: 'refuse', input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '1', reason: '   ', caseRef: 'c' } },
    { verdict: 'refuse', input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '1', reason: 'r', caseRef: '' } },
    {
      verdict: 'refuse',
      input: { originalTxId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ordinal: '1', reason: 'r', caseRef: 'c', entries: [] },
    },
  ],
  output: operatorReverseOutputSchema,
});
