// @vitest-environment node
/** A shop's name in the line of Pay. */
import { expect, it } from 'vitest';
import { passesLike, passIn, placeOfForm, type PassShop } from './passes-in.ts';
import { meantBy } from './state.ts';

const shop = (id: string, name: string): PassShop => ({ id, name, about: '', min: '5', max: '100', step: '1', amounts: null });
const shops = [shop('grocer-one', 'Grocer One'), shop('station-books', 'Station Books')];

// Catches: a price that is guessed out of half a line, and a friend who can't be paid any more because a shop is called alike.
it('reads a shop and its price, and leaves everything else to the line', () => {
  for (const [line, place] of [
    ['grocer one', 'passes/shop/grocer-one'],
    ['Pay  Grocer One $23.47', 'passes/shop/grocer-one/23.47'],
    ['station books 9', 'passes/shop/station-books/9'],
    ['grocer one 23.475', null],
    ['grocer one 0', null],
    ['grocer one 20 euros', null],
    ['grocer 20', null],
    ['grocer onesie', null],
  ] as const) {
    const is = passIn(line, shops);
    expect([line, is && placeOfForm(is)]).toEqual([line, place]);
  }
  expect(passesLike('gro', shops).map(({ id }) => id)).toEqual(['grocer-one']);
  expect([passesLike('g', shops), passesLike('one', shops)]).toEqual([[], []]);
  const engine = { identify: (value: string) => ({ kind: 'person' as const, value }) };
  expect(meantBy('grocer one 20', engine, shops)).toMatchObject({ is: 'pass', amount: '20' });
  expect(meantBy('maya 20', engine, shops)).toMatchObject({ is: 'people' });
});
