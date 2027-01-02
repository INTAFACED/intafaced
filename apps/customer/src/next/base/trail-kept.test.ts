import { describe, expect, it } from 'vitest';
import type { Draft, Known, Live, Order, Plug, Position, Trail } from '../plug.ts';
import { undoOf } from './command/did.ts';
import { coverAll } from './cover.ts';
import { plain } from './dec.ts';
import { trailBehind } from './trail.ts';
import { trailShown } from './trail-same.ts';

const live = <T>(value: T): Live<T> => ({
  read: (): Known<T> => ({ is: 'known', value, at: 0 }),
  watch: () => () => undefined,
});
/** Only the fields these tests read, each of them checked against its type. */
const some = <T extends object>(fields: Partial<T>): T => fields as T;
const TWO: Trail = { by: 'percent', away: '2' };
const held = some<Position>({
  market: 'BTC-PERP',
  side: 'long',
  size: '1',
  guardsRead: 'known',
  stop: { orderId: 's', trigger: '98', trail: TWO, result: null, open: null, covers: '0.5', bare: '0.5' },
  guards: [{ orderId: 's', kind: 'stop', trigger: '98', trail: TWO, covers: '0.5', state: 'armed', rests: 'exchange' }],
});
const entry = some<Order>({
  id: 'e',
  market: 'BTC-PERP',
  side: 'buy',
  kind: 'limit',
  size: '1',
  filled: '0',
  price: '90',
  trigger: null,
  stop: '88',
});
const stop: Order = { ...entry, id: 's', side: 'sell', kind: 'stop', price: null, trigger: '88', trail: TWO, role: 'stop', waitsFor: 'e' };
const plug = some<Plug>({
  markets: live([]),
  positions: live([held]),
  orders: live([entry, stop]),
});
const back = (d: Draft) => {
  const it = undoOf(plug, d)?.do;
  return it && 'draft' in it ? it.draft : null;
};

// Catches: a stop that follows the price coming back as one that stays where it was.
describe('what puts a stop back lets it follow again', () => {
  it('after it was changed or taken off', () => {
    expect(back({ do: 'protect', market: 'BTC-PERP', stop: '97', target: 'keep' })).toMatchObject({ stop: '98', trail: TWO });
    expect(back({ do: 'protect', market: 'BTC-PERP', stop: 'keep', target: '120' })).not.toHaveProperty('trail');
  });
  it('with an order that was cancelled and is placed again', () => {
    expect(back({ do: 'cancel', orders: ['e'] })).toMatchObject({ do: 'open', price: '90', stop: '88', trail: TWO });
  });
  it('and no press covers the rest at a price that would stay behind', () => {
    expect(coverAll(held)).toBeNull();
    const still: Position = { ...held, stop: held.stop && { ...held.stop, trail: undefined } };
    expect(coverAll(still)).toMatchObject({ do: 'protect', stop: '98' });
  });
});

// Catches: an emptied distance in dollars taking the whole desk with it. Found by Bombadil.
describe('a trailing distance in dollars while somebody types it', () => {
  const money = (x: string): string => `$${plain(x)}`;
  it('stands as it is written until it is an amount', () => {
    for (const away of ['', 'h', '12,5168.3', '1e5']) expect(() => trailBehind({ by: 'price', away }, 'long', money)).not.toThrow();
    expect(trailShown({ by: 'price', away: '' }, money)).toBe('–');
    expect(trailShown({ by: 'price', away: '150.50' }, money)).toBe('$150.5');
  });
});

// Catches: an emptied distance in percent reading "% below the highest price since", a sign without a number.
describe('a trailing distance in percent while somebody types it', () => {
  it('says that there is none yet when it is empty', () => {
    expect(trailBehind({ by: 'percent', away: '' }, 'long')).toBe('– below the highest price since');
    expect(trailBehind({ by: 'percent', away: '' }, 'short')).toBe('– above the lowest price since');
    expect(trailShown(TWO)).toBe('2%');
  });
});
