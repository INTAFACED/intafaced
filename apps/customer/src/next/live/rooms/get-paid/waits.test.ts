import { expect, it } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import type { Reading } from '../../services';
import type { Store } from '../../store';
import { backsWait } from './waits';

const ME = `0x${'1'.repeat(40)}`,
  OTHER = `0x${'2'.repeat(40)}`;
const one = (back: string, from = ME) => ({
  back,
  payment: 'p',
  code: 'ABC123123123',
  amount: '12.5',
  until: '2027-01-02T18:40:00.000Z',
  final: false,
  from,
});
const store = <T>(value: T): Store<T> => ({ read: () => value, watch: () => () => undefined });
function reader(answers: Record<string, Reading<unknown>>, { user = 'user-1' as string | null, runs = ['get-paid'], quiet = true } = {}) {
  const asked: string[] = [];
  const now = backsWait({
    api: () => ({}) as ApiClient,
    userId: store(user),
    address: store(ME),
    quiet: () => quiet,
    running: store({ is: 'known', value: runs.map((name) => ({ name })), at: 1 }) as never,
    read: ((key: string) => (asked.push(key), store(answers[key.split(':').at(-1)!]!))) as never,
  });
  return { says: now.read(), asked };
}
const said = (...waiting: unknown[]): Reading<unknown> => ({ data: { waiting }, failure: null, at: 5 }) as never;

// Catches: everybody's Home asking for refunds every few seconds, a visitor's asking at all, and a wallet that is called by itself though it asks for a press.
it('asks often only while one waits, and knows which of them the app can send alone', () => {
  const none = reader({ waits: said() });
  expect([none.says, none.asked]).toEqual([{ is: 'known', value: [], at: 5 }, ['next-get-paid:user-1:waits']]);
  const some = reader({ waits: said(one('a')), 'waits-now': said(one('a'), one('b', OTHER)) });
  expect(some.asked).toHaveLength(2);
  expect(some.says).toMatchObject({
    value: [
      { back: 'a', byItself: true },
      { back: 'b', byItself: false },
    ],
  });
  expect(reader({ waits: said(one('a')), 'waits-now': said(one('a')) }, { quiet: false }).says).toMatchObject({
    value: [{ byItself: false }],
  });
  for (const nobody of [reader({}, { user: null }), reader({}, { runs: ['money'] })])
    expect([nobody.says, nobody.asked]).toEqual([{ is: 'known', value: [], at: 0 }, []]);
});
