import { describe, expect, it } from 'vitest';
import { readDollars, spoken, typedAs } from './amount.ts';
import { SPANISH } from './spanish.ts';

const read = (typed: string, lang: 'en' | 'es'): string => {
  const is = readDollars(typed, lang);
  return is.is === 'one' ? is.amount : is.is === 'two' ? is.amounts.join(' or ') : is.is;
};
// Catches: a thousand times too much or too little, because a point is one thing here and another there.
describe('an amount as it is typed at the counter', () => {
  it.each([
    // typed, in English, in Spanish
    ['730', '730', '730'],
    ['1.500', '1500 or 1.5', '1500'],
    ['1,500', '1500', '1500 or 1.5'],
    ['1.500,50', '1500.5', '1500.5'],
    ['1,500.50', '1500.5', '1500.5'],
    ['1500.50', '1500.5', '1500.5'],
    ['1500,50', '1500.5', '1500.5'],
    ['1.50', '1.5', '1.5'],
    ['1,50', '1.5', '1.5'],
    ['4,5', '4.5', '4.5'],
    ['0,05', '0.05', '0.05'],
    ['1.500.000', '1500000', '1500000'],
    ['1,500,000', '1500000', '1500000'],
    ['12.345.678,90', '12345678.9', '12345678.9'],
    ['1 500', '1500', '1500'],
    ['1 500,50', '1500.5', '1500.5'],
    ['US$ 1.500', '1500 or 1.5', '1500'],
    ['$730', '730', '730'],
    ['730 USD', '730', '730'],
    ['730,', '730', '730'],
    ['007', 'wrong', 'wrong'],
    ['0', 'wrong', 'wrong'],
    ['0,00', 'wrong', 'wrong'],
    ['0.500', 'wrong', 'wrong'],
    ['0,500', 'wrong', 'wrong'],
    ['1500.500', 'wrong', 'wrong'],
    ['1.500,500', 'wrong', 'wrong'],
    ['1,500.500', 'wrong', 'wrong'],
    ['1.50.00', 'wrong', 'wrong'],
    ['1.5000', 'wrong', 'wrong'],
    ['15 00', 'wrong', 'wrong'],
    ['-5', 'wrong', 'wrong'],
    ['1e3', 'wrong', 'wrong'],
    ['diez', 'wrong', 'wrong'],
    ['1234567890123', 'wrong', 'wrong'],
    ['', 'empty', 'empty'],
  ])('reads %s', (typed, en, es) => expect([read(typed, 'en'), read(typed, 'es')]).toEqual([en, es]));
  // Catches: an answer to "which one" that is itself read two ways, or a sale of before that fills in another price.
  it('writes every amount so that it is read as that amount, in both languages', () => {
    for (const amount of ['1500', '1.5', '1.55', '0.05', '999999999999.99', '100', '1000'])
      for (const lang of ['en', 'es'] as const)
        for (const reads of ['en', 'es'] as const) expect(read(typedAs(amount, lang), reads)).toBe(amount);
  });
});
it.each([
  ['730', 'seven hundred thirty dollars', 'setecientos treinta dólares'],
  ['1500', 'one thousand five hundred dollars', 'mil quinientos dólares'],
  ['1.5', 'one dollar and fifty cents', 'un dólar con cincuenta centavos'],
  ['1500.01', 'one thousand five hundred dollars and one cent', 'mil quinientos dólares con un centavo'],
  ['0.05', 'five cents', 'cinco centavos'],
  ['100', 'one hundred dollars', 'cien dólares'],
  ['121', 'one hundred twenty-one dollars', 'ciento veintiún dólares'],
  ['21031', 'twenty-one thousand thirty-one dollars', 'veintiún mil treinta y un dólares'],
  ['1000000', 'one million dollars', 'un millón de dólares'],
  ['2500000', 'two million five hundred thousand dollars', 'dos millones quinientos mil dólares'],
  ['1000000000', 'one billion dollars', 'mil millones de dólares'],
])('says %s in words', (amount, en, es) => expect([spoken(amount, 'en'), spoken(amount, 'es')]).toEqual([en, es]));
// Catches: "$730" on a Spanish page, which is another money there.
it('names dollars wherever a sum stands', () => {
  expect(SPANISH.money('$1,500.50')).toBe('US$\u00a01.500,50');
  expect(SPANISH.money('$730')).toBe('US$\u00a0730');
  expect(SPANISH.money('−$1.20')).toBe('−US$\u00a01,20');
  expect(SPANISH.money('$–')).toBe('US$\u00a0–');
  expect(SPANISH.money('–')).toBe('–');
});
