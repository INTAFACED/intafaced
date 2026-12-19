import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ACTIONS, type ActionId, type ActionSpec } from './registry.js';

const all = Object.entries(ACTIONS) as [ActionId, ActionSpec][];
const money = all.filter(([, spec]) => spec.kind === 'money');

function within(schema: z.ZodType, seen = new Set<unknown>()): z.ZodType[] {
  if (seen.has(schema)) return [];
  seen.add(schema);
  const found: z.ZodType[] = [schema];
  const visit = (value: unknown): void => {
    if (value instanceof z.ZodType) found.push(...within(value, seen));
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) Object.values(value).forEach(visit);
  };
  visit(schema.def);
  if (schema instanceof z.ZodObject) visit({ ...schema.shape });
  return found;
}
const holdsNumber = (schema: z.ZodType) => within(schema).some((s) => s instanceof z.ZodNumber);

describe('the action list', () => {
  // Catches: a money action added or edited to skip the review; the types allow either way to confirm, so only this names the one exception.
  it('sends every money action through the review, except the cancel of one order', () => {
    expect(money.filter(([, spec]) => spec.kind === 'money' && spec.confirm !== 'review').map(([id]) => id)).toEqual(['order.cancel']);
    expect(ACTIONS['order.cancel'].confirm).toBe('single-cancel');
  });

  // Catches: the one action that skips the review offered to a key, a link, a widget or an AI, where no person presses the row's own button.
  it('offers the cancel of one order only on the screen and in the box', () => {
    expect(ACTIONS['order.cancel'].surfaces).toEqual(['screen', 'box']);
  });

  // Catches: an AI or a link offered an action that moves money between accounts; every surface is a valid value, so types can't refuse it.
  it('offers no money move to an agent, an assistant, a widget, an extension or a link', () => {
    const moves = money.filter(([, spec]) => spec.on.includes('balance'));
    expect(moves.map(([id]) => id)).toEqual(['money.move']);
    for (const [, spec] of moves) expect(spec.surfaces.filter((s) => s !== 'screen' && s !== 'box' && s !== 'key')).toEqual([]);
    for (const [id, spec] of money) if (/withdraw|move|transfer|send/u.test(id)) expect(spec.surfaces, id).not.toContain('agent');
  });

  // Catches: an amount, price or share taken as a JavaScript number, which rounds money; garden/no-number-money doesn't read zod schemas.
  it('takes no JavaScript number in any money input', () => {
    expect(holdsNumber(z.object({ nested: z.union([z.string(), z.array(z.number())]) })), 'the search itself finds a nested number').toBe(
      true,
    );
    for (const [id, spec] of money) if (spec.kind === 'money') expect(holdsNumber(spec.input), id).toBe(false);
  });
});

describe('closing a position', () => {
  const close = ACTIONS['position.close'].input;

  // Catches: a close of nothing, of more than all, or a whole close written as a share, which the market block would not recognise as whole.
  it('takes a share only between nothing and all', () => {
    expect(close.safeParse({ part: 'fraction', bps: '2500' }).success).toBe(true);
    for (const bps of ['0', '10000', '99999', '-1', '12.5', '050'])
      expect(close.safeParse({ part: 'fraction', bps }).success, bps).toBe(false);
    expect(close.safeParse({ part: 'size', amount: '0' }).success).toBe(false);
    expect(close.safeParse({ part: 'all', amount: '1' }).success).toBe(false);
  });
});

describe('placing an order', () => {
  const place = ACTIONS['order.place'].input;

  // Catches: a limit order without its price, or a market order that carries one the person never sees applied.
  it('holds a price exactly when the order has one', () => {
    const order = { side: 'buy', amount: { value: '100', unit: 'quote' } };
    expect(place.safeParse({ ...order, type: 'limit', price: '60000' }).success).toBe(true);
    expect(place.safeParse({ ...order, type: 'limit' }).success).toBe(false);
    expect(place.safeParse({ ...order, type: 'market' }).success).toBe(true);
    expect(place.safeParse({ ...order, type: 'market', price: '60000' }).success).toBe(false);
  });
});
