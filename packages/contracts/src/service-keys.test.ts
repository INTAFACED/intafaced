import { describe, expect, it } from 'vitest';
import { createNonceCache } from './service-keys.js';

describe('createNonceCache', () => {
  it('rejects active replays, evicts expired entries (even out of order), and enforces maxEntries', () => {
    const cache = createNonceCache({ maxEntries: 3 });
    expect(cache.add('k1', 120, 100)).toBe('ok');
    expect(cache.add('k2', 110, 100)).toBe('ok');
    expect(cache.add('k3', 130, 100)).toBe('ok');
    expect(cache.size()).toBe(3);

    expect(cache.add('k1', 150, 105)).toBe('replay');
    expect(cache.add('k4', 150, 105)).toBe('full');

    // k2 expires at 110; k1 and k3 remain active
    expect(cache.add('k4', 150, 110)).toBe('ok');
    expect(cache.size()).toBe(3);
    expect(cache.add('k2', 160, 110)).toBe('full');

    // k1 expires at 120; k2 can be re-inserted cleanly once room opens
    expect(cache.add('k2', 160, 120)).toBe('ok');
    expect(cache.size()).toBe(3);
    expect(cache.add('k2', 170, 125)).toBe('replay');

    // After all expire, size drops to 1 on next insert
    expect(cache.add('fresh', 500, 200)).toBe('ok');
    expect(cache.size()).toBe(1);
  });

  it('handles 20,000 active nonces without O(N^2) slowdown', () => {
    const cache = createNonceCache({ maxEntries: 50_000 });
    const start = performance.now();
    for (let i = 0; i < 20_000; i++) {
      if (cache.add(`kid|n-${i}`, 1001 + (i % 60), 1000) !== 'ok') {
        throw new Error(`unexpected outcome at ${i}`);
      }
    }
    const elapsedMs = performance.now() - start;
    expect(cache.size()).toBe(20_000);
    expect(elapsedMs).toBeLessThan(1_000);
  });
});
