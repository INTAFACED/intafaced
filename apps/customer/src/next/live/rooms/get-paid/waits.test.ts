import { expect, it } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import type { Reading } from '../../services';
import type { Store } from '../../store';
import { backsWait, intoWaits } from './waits';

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

// Catches: Home saying that nothing waits, or naming a change, for somebody else or while nobody could say; and a visitor's Home asking at all.
it('names the other wallet that waits, and claims nothing where it can’t be read', () => {
  const next = { id: 'ask', wallet: OTHER, own: true, askedAt: '2027-01-02T10:05:00.000Z', counts: '2027-01-03T10:05:00.000Z' },
    now = (reading: unknown, user: string | null = 'user-1') => {
      const asked: string[] = [];
      const says = intoWaits({
        api: () => ({}) as ApiClient,
        userId: store(user),
        running: store({ is: 'known', value: [{ name: 'get-paid' }], at: 1 }) as never,
        read: ((key: string) => (asked.push(key), store(reading))) as never,
      }).read();
      return { says, asked };
    };
  expect(now({ data: { wallet: ME, own: false, seller: 'maya', next }, failure: null, at: 5 })).toEqual({
    says: { is: 'known', value: [next], at: 5 },
    asked: ['next-get-paid:user-1:into'],
  });
  expect(now({ data: { wallet: ME, own: false, seller: 'maya' }, failure: null, at: 5 }).says).toEqual({ is: 'known', value: [], at: 5 });
  expect(now({ data: null, failure: null, at: 0 }).says).toEqual({ is: 'loading' });
  expect(now({ data: null, failure: null, at: 0 }, null)).toEqual({ says: { is: 'known', value: [], at: 0 }, asked: [] });
});
