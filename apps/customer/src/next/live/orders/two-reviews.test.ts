import { expect, it, vi } from 'vitest';
import { exchange } from './exchange.testkit';

it('separates two tabs reviewing the same market at the same millisecond', async () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-30T00:00:00.000Z') });
  try {
    const x = exchange();
    const draft = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '1' },
      kind: 'limit',
      price: '45000',
      stop: 'none',
      target: 'none',
    } as const;
    const [a, b] = await Promise.all([x.tab().review(draft), x.tab().review(draft)]);
    if ('refused' in a || 'refused' in b) throw new Error('Expected two reviews');
    expect(a.until).toBe(b.until);
    expect(a.id).not.toBe(b.id);
  } finally {
    vi.useRealTimers();
  }
});
