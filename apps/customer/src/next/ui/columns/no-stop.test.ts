import { expect, it } from 'vitest';
import type { Account, Danger } from '../../plug.ts';
import { mostLost, withoutOne, withoutStop } from './no-stop.ts';

const risk = (over: Partial<Danger>): Danger => ({
  kind: 'no stop',
  market: 'BTC-PERP',
  words: 'TEST',
  cost: '2613.4',
  when: 'if it falls 16.3%',
  fix: null,
  ...over,
});
const trade = { market: 'BTC-PERP', value: '15106.01', coin: false };

// Catches: "you can lose all of it: $15,106.01" in an account that holds $2,630: the size of a trade said as its loss.
it('says what a trade can lose, as Home does, and never its size', () => {
  expect(withoutStop([risk({ market: 'ETH-PERP', cost: '1' }), risk({})], trade)).toBe(
    'Without an auto-sell you can lose about $2,613.40 if it falls 16.3%.',
  );
  expect(withoutStop([risk({})], { ...trade, side: 'short' })).toBe(
    'Without an auto-close you can lose about $2,613.40 if it falls 16.3%.',
  );
  expect(withoutOne([risk({ when: 'at worst, if it falls 16.3%' })], trade)).toBe('you can lose about $2,613.40 if it falls 16.3%');
  expect(withoutOne([], trade)).not.toContain('15,106');
  for (const unknown of [null, [], [risk({ cost: null })]]) {
    expect(withoutStop(unknown, trade)).toContain('isn’t known');
    expect(withoutStop(unknown, trade)).not.toContain('15,106');
  }
  expect(withoutStop([], { market: 'SOL-USDC', value: '820.5', coin: true })).toBe('Without an auto-sell you can lose all of it: $820.50.');
});

it('knows what stands behind a trade: the account, or its own margin', () => {
  const account = { equity: '2630.5' } as Account;
  expect(mostLost(account, 'BTC-PERP', { margin: '700', marginMode: 'cross' })).toBe('-2630.5');
  expect(mostLost(account, 'BTC-PERP', { margin: '700', marginMode: 'isolated' })).toBe('-700');
  expect(mostLost({ ...account, unread: ['equity'] }, 'BTC-PERP')).toBeNull();
});
