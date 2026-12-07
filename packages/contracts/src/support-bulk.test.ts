import { describe, expect, it } from 'vitest';
import { supportBulkInputSchema, supportBulkKey, supportBulkPolicySchema } from './support-bulk.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const base = { batchKey: 'batch-0001', ticketIds: [A, B], change: { kind: 'status', status: 'closed' } };

describe('bulk update input', () => {
  it('refuses an empty batch, a repeated request, a short key and a blank reason', () => {
    expect(supportBulkInputSchema.safeParse({ ...base, ticketIds: [] }).success).toBe(false);
    expect(supportBulkInputSchema.safeParse({ ...base, ticketIds: [A, A] }).success).toBe(false);
    expect(supportBulkInputSchema.safeParse({ ...base, batchKey: 'short' }).success).toBe(false);
    expect(supportBulkInputSchema.safeParse({ ...base, reason: '   ' }).success).toBe(false);
    expect(supportBulkInputSchema.parse({ ...base, reason: ' why ' }).reason).toBe('why');
  });
});

describe('bulk result, policy and key', () => {
  it('reads a blank cap as null and names what is missing, never a built-in number', () => {
    expect(supportBulkPolicySchema.parse({ cap: null, missing: 'support.bulk_cap' })).toEqual({ cap: null, missing: 'support.bulk_cap' });
    expect(supportBulkPolicySchema.safeParse({ cap: 0, missing: null }).success).toBe(false);
    expect(supportBulkPolicySchema.safeParse({ cap: null, missing: 'support.other' }).success).toBe(false);
  });
  it('keys a request by the batch and the request, never a random value', () => {
    expect(supportBulkKey('batch-0001', A)).toBe(`bulk:batch-0001:${A}`);
    expect(supportBulkKey('batch-0001', A)).toBe(supportBulkKey('batch-0001', A));
    expect(supportBulkKey('batch-0001', A)).not.toBe(supportBulkKey('batch-0001', B));
  });
});
