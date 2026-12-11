import { describe, expect, it } from 'vitest';
import { KeyBuckets } from './rate-bucket.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';
const KID = '22222222-2222-4222-8222-222222222222';
const KID2 = '44444444-4444-4444-8444-444444444444';

describe('the per-user budget every key of one account shares (J-cex-spot-15 #7)', () => {
  // TEST values: each key bursts 5; the account's keys together burst 7, refilling one token a second.
  const SHARED = { tier: 'base', burst: 5, refillPerMinute: 60, user: { burst: 7, refillPerMinute: 60 } } as const;

  it('two keys of one account spend one budget: past it the call is refused user, with the wait the budget needs', () => {
    const buckets = new KeyBuckets();
    for (let i = 0; i < 5; i += 1) expect(buckets.take(KID, USER, SHARED, 1, 0).ok).toBe(true);
    // The second key's own bucket is full, but only two of the account's seven tokens are left.
    expect(buckets.take(KID2, USER, SHARED, 1, 0)).toMatchObject({ ok: true, remaining: 1 });
    expect(buckets.take(KID2, USER, SHARED, 1, 0)).toMatchObject({ ok: true, remaining: 0 });
    expect(buckets.take(KID2, USER, SHARED, 1, 0)).toEqual({ ok: false, reason: 'user', retryAfterSeconds: 1, cost: 1, burst: 5 });
    // A refused call spends nothing: a second later one token is back in the budget, and the call passes.
    expect(buckets.take(KID2, USER, SHARED, 1, 1_000)).toMatchObject({ ok: true });
    expect(buckets.usage(KID2, USER, 1_000)).toMatchObject({ used: 3, refused: 1 });
  });

  it('another account, or the same account in the sandbox, has a budget of its own', () => {
    const buckets = new KeyBuckets();
    for (let i = 0; i < 5; i += 1) buckets.take(KID, USER, SHARED, 1, 0);
    for (let i = 0; i < 2; i += 1) buckets.take(KID2, USER, SHARED, 1, 0);
    expect(buckets.take(KID2, USER, SHARED, 1, 0).ok).toBe(false);
    expect(buckets.take('55555555-5555-4555-8555-555555555555', OTHER, SHARED, 1, 0).ok).toBe(true);
    expect(buckets.take('66666666-6666-4666-8666-666666666666', USER, { ...SHARED, tier: 'sandbox' }, 1, 0).ok).toBe(true);
  });

  it('a key spent past its own burst is still refused global, not user', () => {
    const buckets = new KeyBuckets();
    const wide = { ...SHARED, user: { burst: 50, refillPerMinute: 60 } };
    for (let i = 0; i < 5; i += 1) buckets.take(KID, USER, wide, 1, 0);
    expect(buckets.take(KID, USER, wide, 1, 0)).toMatchObject({ ok: false, reason: 'global' });
  });
});
