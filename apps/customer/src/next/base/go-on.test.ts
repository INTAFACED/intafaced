// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import type { Draft, Live, Plug, Position, Who } from '../plug';
import { entryOf } from '../../app/newer';
import { keepToGoOn, takeToGoOn } from './go-on';
import { NOT_YET, still } from './known';

const half: Draft = { do: 'close', market: 'BTC', share: '0.5' } as Draft,
  known = <T>(value: T): Live<T> => still({ is: 'known', value, at: 0 });
const plug = (
  of: string | null,
  openedAt: number | null | 'unread',
  as: 'person' | 'visitor' = 'person',
): Pick<Plug, 'who' | 'positions' | 'unsent'> => ({
  who: known({ as } as Who),
  unsent: { all: known(of === null ? null : { of, orders: {} }), keep: () => undefined },
  positions: openedAt === 'unread' ? NOT_YET : known([{ market: 'BTC', side: 'short', openedAt } as Position]),
});
beforeEach(() => sessionStorage.clear());

// Catches: an order that is offered twice, to another person, or for another trade than the one it was asked for.
it('offers the order once, for the same account and the same trade', () => {
  keepToGoOn(plug('ann', 5), half);
  expect(takeToGoOn(plug(null, 5))).toBeUndefined();
  expect(takeToGoOn(plug('ann', 'unread'))).toBeUndefined();
  // The trade is read, and since when it is open isn't yet.
  expect(takeToGoOn(plug('ann', null))).toBeUndefined();
  expect(takeToGoOn(plug('ann', 5))).toEqual(half);
  expect(takeToGoOn(plug('ann', 5))).toBeNull();

  keepToGoOn(plug('ann', 5), half);
  expect(takeToGoOn(plug('ben', 5))).toBeNull();
  expect(sessionStorage.length).toBe(0);

  keepToGoOn(plug('ann', 5), half);
  expect(takeToGoOn(plug(null, 5, 'visitor'))).toBeNull();
  expect(sessionStorage.length).toBe(0);

  keepToGoOn(plug('ann', 5), half);
  expect(takeToGoOn(plug('ann', 6))).toBeNull();
  expect(sessionStorage.length).toBe(0);
});

it('knows a version by its first file', () => {
  expect(entryOf('<script type="module" crossorigin src="/assets/index-Ab_c-12.js"></script>')).toBe('/assets/index-Ab_c-12.js');
  expect(entryOf('<html></html>')).toBeNull();
});
