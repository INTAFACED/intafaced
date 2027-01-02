import { describe, expect, it } from 'vitest';
import type { Passage } from './lists';
import { createTold } from './told';

const row = (hash: string, at: number, asset = 'USDC', k = 0): Passage['rows'][number] => ({
  ...{ id: `wallet:${hash}:${k}`, hash, at, network: 'Base', asset, amount: '5', way: 'in', with: '0xben' },
  ...{ sure: true, failed: false, link: null },
});
const cost = (hash: string, at: number) => ({ hash, at, network: 'Base', asset: 'ETH', amount: '0.1', failed: false });
const list = (rows: Passage['rows'], more: Partial<Passage> = {}): Passage => ({
  ...{ network: 'Base', chainId: 1, from: 0, coins: null, rows, costs: [] },
  ...more,
});
const ids = ({ rows }: Passage) => rows.map((one) => one.id);

// Catches: $1,143.50 for $1,148.50 when the last day began, after a list lost the $5 that it had told of (#19776).
describe('the list of payments of one network', () => {
  it('keeps a payment that a newer reading lacks, with what it cost, and only for who stands here', () => {
    const told = createTold();
    told('ann', list([row('b', 20), row('a', 10)], { costs: [cost('a', 10)] }));
    const now = list([row('c', 30), row('b', 20)]);
    const is = told('ann', now);
    expect([ids(is), is.costs]).toEqual([['wallet:c:0', 'wallet:b:0', 'wallet:a:0'], [cost('a', 10)]]);
    // the same reading is the same answer, and one that is whole stands as it came
    expect(told('ann', now)).toBe(is);
    const whole = list([row('c', 30), row('b', 20), row('a', 10)], { costs: [cost('a', 10)] });
    expect(told('ann', whole)).toBe(whole);
    expect(ids(told('ben', now))).toEqual(['wallet:c:0', 'wallet:b:0']);
    expect(ids(told('ann', now))).toEqual(['wallet:c:0', 'wallet:b:0']);
  });
  it('keeps a transaction whole that comes back with a part of what it moved', () => {
    const told = createTold();
    told('ann', list([row('a', 10, 'USDC', 0), row('a', 10, 'WETH', 1)]));
    const is = told('ann', list([row('a', 10, 'WETH', 0)]));
    expect(is.rows.map((one) => one.asset)).toEqual(['USDC', 'WETH']);
  });
  it('reaches as far back as before when the oldest falls off a full list, and no further than it knows after a gap', () => {
    const told = createTold();
    told('ann', list([row('b', 20), row('a', 10)]));
    const full = told('ann', list([row('c', 30), row('b', 20)], { from: 20 }));
    expect([full.from, ids(full)]).toEqual([0, ['wallet:c:0', 'wallet:b:0', 'wallet:a:0']]);
    const gap = told('ann', list([row('f', 60), row('e', 50)], { from: 50 }));
    expect([gap.from, ids(gap)]).toEqual([50, ['wallet:f:0', 'wallet:e:0']]);
    // nobody reads the network for a moment, and then the list lacks one
    const none = list([], { from: null });
    expect(told('ann', none)).toBe(none);
    expect(ids(told('ann', list([row('f', 60)], { from: 50 })))).toEqual(['wallet:f:0', 'wallet:e:0']);
  });
});
