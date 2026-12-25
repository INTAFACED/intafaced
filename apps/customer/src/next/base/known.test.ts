import { describe, expect, it } from 'vitest';
import type { Known } from '../plug.ts';
import { NOT_YET, sameKnown, still } from './known.ts';

describe('still', () => {
  // Catches: inline Live stand-ins returning a fresh Known object on every read, triggering React #185 loops in useSyncExternalStore.
  it('returns the exact same snapshot reference on every read and a no-op watch', () => {
    const snapshots: Known<unknown>[] = [
      { is: 'known', value: { list: [] as string[] }, at: 0 },
      { is: 'old', value: '10', at: 42 },
      { is: 'unknown', why: '' },
      { is: 'loading' },
    ];
    for (const snapshot of snapshots) {
      const live = still(snapshot);
      const first = live.read();
      const second = live.read();
      expect(Object.is(first, second)).toBe(true);
      expect(Object.is(first, snapshot)).toBe(true);
      const stop = live.watch(() => undefined);
      expect(typeof stop).toBe('function');
      stop();
    }
    expect(Object.is(NOT_YET.read(), NOT_YET.read())).toBe(true);
    expect(NOT_YET.read()).toEqual({ is: 'loading' });
  });
});

describe('sameKnown', () => {
  // Catches: Known equality zeroing out timestamps (dropping freshness updates on 'known' and 'old') or ignoring 'unknown' failure reasons.
  it('detects state, timestamp, failure reason, and value changes', () => {
    expect(sameKnown({ is: 'loading' }, { is: 'loading' })).toBe(true);
    expect(sameKnown({ is: 'known', value: { a: 1 }, at: 10 }, { is: 'known', value: { a: 1 }, at: 10 })).toBe(true);
    expect(sameKnown({ is: 'known', value: { a: 1 }, at: 10 }, { is: 'known', value: { a: 1 }, at: 20 })).toBe(false);
    expect(sameKnown({ is: 'known', value: { a: 1 }, at: 10 }, { is: 'known', value: { a: 2 }, at: 10 })).toBe(false);
    expect(sameKnown({ is: 'known', value: 1, at: 10 }, { is: 'old', value: 1, at: 10 })).toBe(false);

    expect(sameKnown({ is: 'old', value: [1, 2], at: 10 }, { is: 'old', value: [1, 2], at: 10 })).toBe(true);
    expect(sameKnown({ is: 'old', value: [1, 2], at: 10 }, { is: 'old', value: [1, 2], at: 20 })).toBe(false);

    expect(sameKnown({ is: 'unknown', why: 'offline' }, { is: 'unknown', why: 'offline' })).toBe(true);
    expect(sameKnown({ is: 'unknown', why: 'offline' }, { is: 'unknown', why: 'timeout' })).toBe(false);
    expect(sameKnown({ is: 'loading' }, { is: 'unknown', why: '' })).toBe(false);
  });

  // Catches: JSON.stringify-based Known equality throwing TypeError when values contain bigint.
  it('compares bigint values without throwing', () => {
    const a: Known<{ scaled: bigint; nested: readonly bigint[] }> = { is: 'known', value: { scaled: 100n, nested: [1n, 2n] }, at: 5 };
    const b: Known<{ scaled: bigint; nested: readonly bigint[] }> = { is: 'known', value: { scaled: 100n, nested: [1n, 2n] }, at: 5 };
    const c: Known<{ scaled: bigint; nested: readonly bigint[] }> = { is: 'known', value: { scaled: 101n, nested: [1n, 2n] }, at: 5 };
    expect(sameKnown(a, b)).toBe(true);
    expect(sameKnown(a, c)).toBe(false);
  });
});
