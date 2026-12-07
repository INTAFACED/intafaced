import { describe, expect, it } from 'vitest';
import { supportMergeInputSchema } from './support-merge.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('merge input', () => {
  it('needs a source, a survivor and a reason', () => {
    expect(supportMergeInputSchema.safeParse({ sourceId: A, survivorId: B, reason: 'same issue' }).success).toBe(true);
    expect(supportMergeInputSchema.safeParse({ sourceId: A, survivorId: B }).success).toBe(false);
    expect(supportMergeInputSchema.safeParse({ sourceId: A, survivorId: B, reason: '   ' }).success).toBe(false);
    expect(supportMergeInputSchema.safeParse({ sourceId: A, survivorId: 'x', reason: 'r' }).success).toBe(false);
  });
});
