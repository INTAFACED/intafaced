// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import type { Draft, Plug, Position } from '../plug';
import { entryOf } from '../../app/newer';
import { keepToGoOn, takeToGoOn } from './go-on';

const half: Draft = { do: 'close', market: 'BTC', share: '0.5' } as Draft,
  known = <T>(value: T) => ({ read: () => ({ is: 'known', value, at: 0 }), watch: () => () => undefined });
const plug = (of: string | null, openedAt: number | null, as: 'person' | 'visitor' = 'person'): Plug =>
  ({
    who: known({ as }),
    unsent: { all: known(of && { of, orders: {} }) },
    positions: openedAt === null ? { read: () => ({ is: 'loading' }) } : known([{ market: 'BTC', side: 'short', openedAt } as Position]),
  }) as unknown as Plug;
beforeEach(() => sessionStorage.clear());

// Catches: an order that is offered twice, to another person, or for another trade than the one it was asked for.
it('offers the order once, for the same account and the same trade', () => {
  keepToGoOn(plug('ann', 5), half);
  expect(takeToGoOn(plug(null, 5))).toBeUndefined();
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
