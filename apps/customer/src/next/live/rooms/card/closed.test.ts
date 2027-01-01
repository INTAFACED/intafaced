// @vitest-environment node
import { expect, it } from 'vitest';
import { BANK_CARDS_LIST } from '@intafaced/contracts/bank-cards-procedures';
import { BANK_CARDS_TILL_READY } from '@intafaced/contracts/bank-cards-2-procedures';
import type { Reading } from '../../services';
import type { Store } from '../../store';
import type { RoomDeps } from '../index';
import { cardsClosed } from './closed.ts';

const DOWN: Reading<unknown>['failure'] = { ok: false, reason: 'unreachable', message: 'Down.' };
/** What the room says for what the bank answers: null is no answer yet, 'down' none at all. */
function said(user: string | null, makes: boolean | null | 'down', cards: number | null | 'down' = null, wallet = false) {
  const told = (answer: unknown): Store<Reading<unknown>> => {
      const now = { data: answer === 'down' ? null : answer, failure: answer === 'down' ? DOWN : null, at: 1 };
      return { read: () => now, watch: () => () => undefined };
    },
    asked: string[] = [],
    read: RoomDeps['read'] = <T>(key: string) => {
      asked.push(key);
      return (
        key.startsWith('card:makes:')
          ? told(typeof makes === 'boolean' ? { ready: makes } : makes)
          : told(typeof cards === 'number' ? Array.from({ length: cards }, () => ({})) : cards)
      ) as Store<Reading<T>>;
    },
    now = cardsClosed({
      api: () => ({}) as never,
      userId: { read: () => user, watch: () => () => undefined },
      read,
      ...(wallet && {
        sign: async () => ({ status: 'rejected' as const }),
        address: { read: () => 'owner', watch: () => () => undefined },
      }),
    }).read();
  return { now: 'value' in now ? now.value : now.is, asked };
}

// Catches: a list that leads a newcomer to a card nobody can get, and one that takes the way to their own card from somebody who has one.
it('is closed only for somebody without a card while none can be made', () => {
  expect(said('one', false, 0).now).toBe(true);
  expect(said('one', false, 1).now).toBe(false);
  expect(said('one', true).now).toBe(false);
});

// Catches: hiding a new wallet card on Pay when the Spending card programme is closed.
it('lets a signed-in wallet make a card without waiting for the bank', () => {
  expect(said('one', false, 0, true)).toEqual({ now: false, asked: [] });
});

// Catches: a room that goes away because its service doesn't answer, and one offered before the answer is there.
it('is never called closed without an answer, and doesn’t guess while it waits', () => {
  expect(said('one', 'down').now).toBe(false);
  expect(said('one', false, 'down').now).toBe(false);
  expect(said('one', null).now).toBe('loading');
  expect(said('one', false, null).now).toBe('loading');
});

// Catches: a question about cards asked for nobody, and an answer that goes from one person to the next.
it('asks for each person, and for nobody who isn’t signed in', () => {
  expect(said(null, false, 0)).toEqual({ now: false, asked: [] });
  expect(new Set(said('two', false, 0).asked)).toEqual(new Set(['card:makes:two', 'card:any:two']));
  expect([BANK_CARDS_TILL_READY.kind, BANK_CARDS_LIST.kind]).toEqual(['query', 'query']);
});
