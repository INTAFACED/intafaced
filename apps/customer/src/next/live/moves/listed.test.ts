import { describe, expect, it, vi } from 'vitest';
import type { Known, Live } from '../../plug';
import type { Money, Move } from '../../plug/money';
import type { Row } from './sending/rows';

vi.mock('../account', () => ({ whose: () => 'me' }));
vi.mock('../money/then', () => ({
  answer: (one: Known<unknown>) =>
    'value' in one
      ? { value: one.value, at: one.at }
      : one.is === 'loading'
        ? { missing: 'loading' }
        : { missing: 'unread', why: (one as { why: string }).why },
}));
const { withMoves } = await import('./listed');

const move = (id: string, startedAt: number, endedAt: number | null = null): Move => ({ id, startedAt, endedAt }) as Move;
const row = (listed: string | null, one: Move): Row => ({ listed, move: one });
const now = <T>(value: Known<T>): Live<T> => ({ read: () => value, watch: () => () => undefined });
const known = <T>(value: T): Known<T> => ({ is: 'known', value, at: 1 });
const UNREAD = { is: 'unknown', why: 'The exchange didn’t answer.' } as const;
const joined = (listed: Known<readonly Move[]>, own: Known<readonly Row[]>) => {
  const move = (id: string): Live<Move | null> =>
    now('value' in listed ? known(listed.value.find((one) => one.id === id) ?? null) : listed);
  return withMoves({ moves: now(listed), move } as Money, now(own));
};
const ids = (money: Money) => {
  const all = money.moves.read();
  return 'value' in all ? all.value.map((one) => one.id) : all;
};

describe('one list of moves', () => {
  it('tells a move once, as it was written down here, and finds it under both names', () => {
    const mine = move('withdraw:1', 5, 9);
    const money = joined(
      known([move('deposit:0xa', 7, 8), move('withdrawal:104', 5)]),
      known([row('withdrawal:104', mine), row(null, move('withdraw:2', 3))]),
    );
    expect(ids(money)).toEqual(['withdraw:2', 'deposit:0xa', 'withdraw:1']);
    for (const name of ['withdraw:1', 'withdrawal:104']) expect(money.move(name).read()).toMatchObject({ value: mine });
    expect(money.move('deposit:0xa').read()).toMatchObject({ value: { id: 'deposit:0xa' } });
    expect(money.move('nothing').read()).toMatchObject({ value: null });
  });

  it('keeps showing what waits for the person while the exchange’s list isn’t read, and never calls that list empty', () => {
    const waits = known([row(null, move('withdraw:2', 3))]);
    expect(ids(joined(UNREAD, waits))).toEqual(['withdraw:2']);
    expect(ids(joined({ is: 'loading' }, waits))).toEqual(['withdraw:2']);
    expect(ids(joined(UNREAD, known([row(null, move('withdraw:1', 3, 4))])))).toEqual(UNREAD);
    expect(ids(joined(UNREAD, known([])))).toEqual(UNREAD);
  });

  it('says that what was sent from here can’t be read, and shows no list without it', () => {
    const money = joined(known([move('withdrawal:104', 5)]), UNREAD);
    expect(ids(money)).toEqual(UNREAD);
    expect(money.move('withdrawal:104').read()).toEqual(UNREAD);
  });
});
