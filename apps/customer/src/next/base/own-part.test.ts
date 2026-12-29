import { expect, it } from 'vitest';
import { ownPart } from './own-part.ts';
import type { Draft } from '../plug.ts';

const trade = {
  do: 'open',
  market: 'ETH-PERP',
  side: 'long',
  size: { in: 'quote', amount: '200' },
  kind: 'market',
  stop: 'none',
  target: 'none',
} as Draft;

it('says the leverage of the trade that is there, also where nobody named one', () => {
  expect(ownPart(trade, { margin: '66.66', value: '199.98', effect: 'adds' })).toEqual({
    name: 'Your money in it, at 3×',
    amount: '66.66',
  });
  expect(ownPart({ ...trade, leverage: '5' } as Draft, { margin: '40', value: '200', effect: 'opens' })!.name).toBe(
    'Your money in it, at 5×',
  );
});
it('never says a sum at a leverage it was not worked out with', () => {
  const five = { ...trade, leverage: '5' } as Draft;
  expect(ownPart(five, { margin: '66.66', value: '199.98', effect: 'adds' })!.name).toBe('Your money in it, at 3×');
  expect(ownPart(five, { margin: '70', value: '199.98', effect: 'adds' })!.name).toBe('Your money in it');
  expect(ownPart(five, { margin: '40', value: null, effect: 'opens' })!.name).toBe('Your money in it, at 5×');
});
it('names none where there is none, or where the two figures don’t meet', () => {
  expect(ownPart(trade, { margin: '199.98', value: '199.98', effect: 'opens' })!.name).toBe('Your money in it');
  expect(ownPart(trade, { margin: '70', value: '199.98', effect: 'opens' })!.name).toBe('Your money in it');
  expect(ownPart(trade, { margin: '66.66', value: null, effect: 'opens' })!.name).toBe('Your money in it');
});
