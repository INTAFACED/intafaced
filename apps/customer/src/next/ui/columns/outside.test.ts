import { expect, it } from 'vitest';
import { activityOf, rowsOf } from '../../live/money/activity.ts';
import { cost, d, none, NOW, passed } from '../../live/money/month.testkit.ts';
import { movedOf } from '../../live/money/moved.ts';
import type { Line } from '../../plug/money.ts';
import { cameSaid } from '../glass/came.ts';
import { addedSaid, cameOrWent } from './outside.ts';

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

// Catches: a new account's total went from $10,000 to $11,001 beside "$0.00 in 24h", and nothing there said that money had come (#23523).
it('says under the total what came in the last 24 hours, and where when that is the wallet alone', () => {
  const now = 100_000_000,
    wallet = (id: string, over: Partial<Line> = {}) => line(id, { at: now - 1000, where: 'wallet', ...over });
  const first = [wallet('usdc', { amount: '1000', effect: '1000' }), wallet('eth', { amount: null, coin: '0.001', effect: '1.53' })];
  expect(addedSaid(first, now)).toBe('+$1,001.53 added to your wallet');
  expect(addedSaid([...first, line('there', { at: now, effect: '5' })], now)).toBe('+$1,006.53 added');
  expect(addedSaid([...first, wallet('went', { what: 'withdrawal', amount: '-2', effect: '-2' })], now)).toBe(
    '+$1,001.53 added, −$2 taken out',
  );
  expect(addedSaid([wallet('old', { at: 1 }), wallet('waits', { state: 'on its way' })], now)).toBeNull();
});
