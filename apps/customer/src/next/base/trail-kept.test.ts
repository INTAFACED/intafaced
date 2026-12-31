import { describe, expect, it } from 'vitest';
import type { Draft, Known, Live, Order, Plug, Position } from '../plug.ts';
import { undoOf } from './command/did.ts';
import { coverAll } from './cover.ts';

const live = <T>(value: T): Live<T> => ({
  read: (): Known<T> => ({ is: 'known', value, at: 0 }),
  watch: () => () => undefined,
});
const TWO = { by: 'percent', away: '2' } as const;
const held = {
  market: 'BTC-PERP',
  side: 'long',
  size: '1',
  guardsRead: 'known',
  stop: { orderId: 's', trigger: '98', trail: TWO, result: null, open: null, covers: '0.5', bare: '0.5' },
  guards: [{ orderId: 's', kind: 'stop', trigger: '98', trail: TWO, covers: '0.5', state: 'armed', rests: 'exchange' }],
} as unknown as Position;
const entry = { id: 'e', market: 'BTC-PERP', side: 'buy', kind: 'limit', size: '1', filled: '0', price: '90', trigger: null, stop: '88' };
const stop = { ...entry, id: 's', side: 'sell', kind: 'stop', price: null, trigger: '88', trail: TWO, role: 'stop', waitsFor: 'e' };
const plug = {
  markets: live([]),
  positions: live([held]),
  orders: live([entry, stop] as unknown as Order[]),
} as unknown as Plug;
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
    const still = { ...held, stop: { ...held.stop!, trail: undefined } } as unknown as Position;
    expect(coverAll(still)).toMatchObject({ do: 'protect', stop: '98' });
  });
});
