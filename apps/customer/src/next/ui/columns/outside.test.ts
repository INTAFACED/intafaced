import { expect, it } from 'vitest';
import { activityOf, rowsOf } from '../../live/money/activity.ts';
import { cost, d, none, NOW, passed } from '../../live/money/month.testkit.ts';
import { movedOf } from '../../live/money/moved.ts';
import type { Line } from '../../plug/money.ts';
import { cameSaid } from '../glass/came.ts';
import { cameOrWent } from './outside.ts';

const line = (id: string, over: Partial<Line> = {}): Line => ({
  id,
  at: 1,
  what: 'deposit',
  words: 'USDC received',
  market: null,
  amount: '9',
  state: 'done',
  more: null,
  asset: 'USDC',
  effect: '9',
  fee: '0',
  where: 'trading',
  ...over,
});

// Catches: "+$9 added" on the line of a copied account, for what came into the person's own wallet beside it (seen on the beta).
it('marks only what came to or left what the line counts', () => {
  const all = [
    line('here'),
    line('wallet', { where: 'wallet', aside: true, effect: '0' }),
    line('between', { what: 'transfer' }),
    line('waits', { state: 'on its way' }),
    line('went', { what: 'withdrawal' }),
  ];
  expect(cameOrWent(all).map(({ id }) => id)).toEqual(['here', 'went']);
});

// Catches: "$0 added" for $0.40 and a coin worth $1.57 that came in on one day, where the month on Money says "Came in +$1.97" (#20606).
it('counts a coin for what it was worth, and says the same sums as Money', () => {
  const moved = movedOf({
    ...none,
    passed: [
      passed('in', 'USDC', '0.4', 2, '0x1'),
      passed('in', 'ETH', '0.001', 2, '0x2'),
      passed('out', 'ETH', '0.0002', 1, '0x3'),
      passed('in', 'ODD', '3', 1, '0x4'),
    ],
    costs: [cost('0x3', '0.0001', 1)],
  });
  const { lines, sums } = activityOf(
    rowsOf(moved, (asset) => (asset === 'ETH' ? d('1570') : null)),
    { what: 'money' },
    100,
    [],
    NOW,
  );
  expect([sums.in, sums.out]).toEqual(['1.97', '-0.314']);
  const crossed = cameOrWent(lines);
  expect(cameSaid(crossed)).toBe('+$1.97 added, a coin of unknown worth added, −$0.31 taken out');
  expect(cameSaid(crossed.filter((one) => one.amount === '0.4'))).toBe('+$0.40 added');
});

it('leaves the fee out of what went, and takes the amount where a list says no effect', () => {
  const went = { what: 'withdrawal', amount: '-145', effect: '-145', fee: '1' } as const;
  expect(cameOrWent([line('went', went)])).toEqual([{ id: 'went', at: 1, amount: '-144', out: true }]);
  expect(cameOrWent([line('plain', { ...went, effect: null, fee: null })])[0]!.amount).toBe('-145');
});
