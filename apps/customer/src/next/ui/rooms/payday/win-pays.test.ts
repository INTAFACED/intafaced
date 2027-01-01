import { expect, it } from 'vitest';
import type { Known } from '../../../plug.ts';
import type { Move } from '../../../plug/money.ts';
import type { DueBill, PaydayPlan } from '../../../plug/payday.ts';
import type { FromTrading, SpendNow } from '../../../plug/spend.ts';
import { winPays, type Seen } from './win-pays.ts';

const now = Date.parse('2027-01-01T10:00:00Z'),
  at = now - 3_600_000,
  known = <T>(value: T): Known<T> => ({ is: 'known', value, at: now }) as Known<T>,
  won = { is: 'closed' as const, net: '1085.189', closedAt: at },
  bill = (more: Partial<DueBill> = {}): DueBill => ({
    id: 'r',
    name: 'Rent',
    amount: '800',
    dueAt: '2027-01-12T00:00:00.000Z',
    stage: 'waiting',
    receipt: null,
    ...more,
  }),
  plan = (more: Partial<PaydayPlan> = {}): PaydayPlan => ({ weekly: true, rule: null, moves: [], bills: [], ...more }),
  move = (more: Partial<Move>): Move =>
    ({
      asset: 'USDC',
      amount: '500',
      startedAt: at + 1000,
      state: 'arrived',
      from: { where: 'trading' },
      to: { where: 'spending' },
      ...more,
    }) as Move;
const partial = <T>(of: Partial<T>): T => of as T;
const seen = ({ free = '0', most = '9000', of = plan(), moves = [] as readonly Move[], least = '2' as string | null } = {}): Seen => ({
  trading: known(partial<FromTrading>({ most, fee: '1', to: 'spending' })),
  spending: known(partial<SpendNow>({ parts: [partial<SpendNow['parts'][number]>({ pocket: 'spending', amount: free })] })),
  plan: known(of),
  moves: known(moves),
  least,
});

it('says what the win covers of the next bill, after the fee and never a cent more than it made', () => {
  expect(winPays(won, seen(), now)).toEqual({
    to: 'spending',
    out: '1085.18',
    arrives: '1084.18',
    words: 'Into Spending, after the $1.00 fee',
    friday: null,
  });
  const says = (free: string, bills: DueBill[], net = won.net) => winPays({ ...won, net }, seen({ free, of: plan({ bills }) }), now)?.words;
  expect(says('0', [bill()])).toBe('Covers Rent, $800.00, and leaves you $284.18');
  expect(says('150', [bill()])).toBe('Covers the $650.00 Rent still needs, and leaves you $434.18');
  expect(says('0', [bill()], '301')).toBe('Covers $300.00 of Rent, $800.00');
  expect(says('900', [bill()])).toBe('Into Spending, after the $1.00 fee. Rent is covered already');
  // What is set aside needs nothing, and the bill that is due first comes first.
  expect(says('0', [bill({ stage: 'reserved' })])).toBe('Into Spending, after the $1.00 fee');
  expect(says('0', [bill(), bill({ id: 's', name: 'Studio', amount: '40', dueAt: '2027-01-05T00:00:00.000Z' })])).toContain(
    'Studio, $40.00',
  );
});
// Catches: another amount on the button than what arrives, a loss offered as money made, and the Spending sentence for dollars that go into the wallet.
it('into the own wallet it says what was made and what the way costs, and no more than may leave', () => {
  const into = (more: Parameters<typeof seen>[0] = {}): Seen => ({
    ...seen({ ...more, of: plan({ paydayTo: 'wallet', bills: [bill()] }) }),
    fee: '1',
  });
  expect(winPays({ ...won, net: '42.109' }, into(), now)).toEqual({
    to: 'wallet',
    out: '42.1',
    arrives: '41.1',
    words: '$42.10 made. The fee is $1.00',
    friday: null,
  });
  expect(winPays({ ...won, net: '42.1' }, into({ most: '30' }), now)).toMatchObject({
    out: '30',
    arrives: '29',
    words: '$42.10 made. $30.00 of it can leave now. The fee is $1.00',
  });
  expect(winPays({ ...won, net: '-42.1' }, into(), now)).toBeNull();
  expect(winPays({ ...won, net: '42.1' }, into({ moves: [move({ amount: '42.1', to: { where: 'wallet' } })] }), now)).toBeNull();
  // Nobody says what it costs: then nothing is offered.
  expect(winPays(won, { ...into(), fee: null }, now)).toBeNull();
});
it('doesn’t say what a bill still needs while nobody says what is in Spending', () => {
  const beside = { ...seen({ of: plan({ bills: [bill()] }) }), spending: known(null) };
  expect(winPays(won, beside, now)?.words).toBe('Into Spending, after the $1.00 fee');
});
it('offers no more than may leave, and never the same win twice', () => {
  expect(winPays(won, seen({ most: '700.5' }), now)?.out).toBe('700.5');
  expect(winPays(won, seen({ moves: [move({})] }), now)?.out).toBe('585.18');
  // What came back is still theirs to move. What nobody can answer for yet is not.
  expect(winPays(won, seen({ moves: [move({ state: 'came back' })] }), now)?.out).toBe('1085.18');
  expect(winPays(won, seen({ moves: [move({ state: 'asking', amount: '1085.18' })] }), now)).toBeNull();
  expect(winPays(won, seen({ moves: [move({ startedAt: at - 1 })] }), now)?.out).toBe('1085.18');
});
it('stays silent about a loss, an old win, one too small to move, and whatever isn’t read', () => {
  expect(winPays({ ...won, net: '-3' }, seen(), now)).toBeNull();
  expect(winPays({ ...won, net: null }, seen(), now)).toBeNull();
  expect(winPays({ ...won, is: 'open' }, seen(), now)).toBeNull();
  expect(winPays({ ...won, closedAt: now - 8 * 86_400_000 }, seen(), now)).toBeNull();
  expect(winPays({ ...won, net: '1.5' }, seen(), now)).toBeNull();
  for (const part of ['trading', 'plan', 'moves'] as const)
    expect(winPays(won, { ...seen(), [part]: { is: 'unknown', why: 'x' } } as Seen, now)).toBeNull();
  // Without Spending it says only what it brings, and nothing of the bill.
  const unread = { ...seen({ of: plan({ bills: [bill()] }) }), spending: { is: 'unknown', why: 'x' } } as Seen;
  expect(winPays(won, unread, now)?.words).toBe('Into Spending, after the $1.00 fee');
});
it('says that their Friday stays, and promises nothing of this win for it', () => {
  const rule = (earnings: string, cap: string) => plan({ rule: { weekday: 'friday', cap, earnings, nextRunAt: '2027-01-08T00:00:00Z' } });
  expect(winPays(won, seen({ of: rule('share', '25') }), now)?.friday).toBe('Your Friday stays as it is: 25% of new wins.');
  expect(winPays(won, seen({ of: rule('fixed', '950') }), now)?.friday).toBe('Your Friday stays as it is: up to $950.00 from new wins.');
  expect(winPays(won, seen({ of: rule('paused', '1') }), now)?.friday).toBeNull();
});
