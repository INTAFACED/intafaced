import { expect, it } from 'vitest';
import { checkedOf, withChecks } from './trade-checks.ts';
import { groupsOf } from './trade-results.ts';

const M = 60_000,
  trade = (market: string, openedAt: number, closedAt: number, result = '1') => ({
    id: `${market}${openedAt}`,
    market,
    side: 'long' as const,
    result,
    openedAt,
    closedAt,
  }),
  check = (market: string, at: number, ...open: string[]) => ({ market, at, open });

// Catches: a list that stands beside another trade than its own, so that "all ticked" is counted for trades nobody had checked.
it('gives a checklist to the trade its order opened, and to no other', () => {
  const trades = [
    trade('BTC', 10 * M, 20 * M, '5'),
    trade('BTC', 40 * M, 50 * M, '-3'),
    trade('BTC', 50 * M, 60 * M),
    trade('ETH', 41 * M, 42 * M),
  ];
  const of = checkedOf(
    [
      check('BTC', 10 * M - 800), // opened the first
      check('BTC', 15 * M, 'News'), // added to it, and says nothing about the next
      check('BTC', 50 * M - 900, 'News'), // turned the second one round into the third
    ],
    trades,
  );
  expect([...of]).toEqual([
    [`BTC:${10 * M}`, true],
    [`BTC:${50 * M}`, false],
  ]);
  expect(groupsOf(withChecks(trades, of), 'Checklist').map(({ name, results }) => [name, results.count, results.total])).toEqual([
    ['All ticked', 1, '5'],
    ['Not all ticked', 1, '1'],
    ['No checklist', 2, '-2'],
  ]);
});
it('takes the last list before the opening, a little clock difference included, and none that is a week old', () => {
  const late = 30 * 86_400_000;
  expect([...checkedOf([check('BTC', M, 'News'), check('BTC', 2 * M + 1500)], [trade('BTC', 2 * M, 3 * M)]).values()]).toEqual([true]);
  expect(checkedOf([check('BTC', M)], [trade('BTC', late, late + M)]).size).toBe(0);
});
