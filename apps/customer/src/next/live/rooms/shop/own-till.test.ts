// @vitest-environment node
import { expect, it } from 'vitest';
import type { Reading } from '../../services';
import type { Store } from '../../store';
import type { RoomDeps } from '../index';
import { ownTill } from './own-till.ts';

const DOWN: Reading<unknown>['failure'] = { ok: false, reason: 'unreachable', message: 'Down.' };
/** What Search finds of a shop for what the bank answers: undefined is no answer yet, 'down' none at all. */
function found(user: string | null, shop: object | null | undefined | 'down', till?: 'usd') {
  const asked: string[] = [],
    now: Reading<unknown> =
      shop === 'down' ? { data: null, failure: DOWN, at: 1 } : { data: shop === undefined ? null : { shop }, failure: null, at: 1 },
    read: RoomDeps['read'] = <T>(key: string) => {
      asked.push(key);
      return { read: () => now, watch: () => () => undefined } as Store<Reading<T>>;
    },
    said = ownTill({ api: () => ({}) as never, userId: { read: () => user, watch: () => () => undefined }, read }, till).read();
  return { now: 'value' in said ? said.value.map((one) => one.part) : said.is, asked };
}

// Catches: a till offered as their own to somebody who opened no shop, or while nobody can say, and the shop of whoever was here before (#23593).
it('has the till only of a shop that this person opened', () => {
  const shop = { name: 'TEST Cafe', city: 'Ubud', number: '1' };
  expect(found('one', shop, 'usd')).toEqual({ now: ['till'], asked: ['next-own-till:usd:one'] });
  expect(found('two', shop)).toEqual({ now: ['shop'], asked: ['next-own-till:idr:two'] });
  expect(found('one', null, 'usd').now).toEqual([]);
  expect(found('one', 'down', 'usd').now).toEqual([]);
  expect(found('one', undefined, 'usd').now).toBe('loading');
  expect(found(null, shop, 'usd')).toEqual({ now: [], asked: [] });
});
