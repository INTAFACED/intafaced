import { expect, it } from 'vitest';
import { agreedPassText, isSold, passesFor, readAgreedPass, type Sells } from './passes.js';

const few: Sells = { min: 1_000n, max: 10_000n, amounts: [5_000n, 1_000n, 10_000n, 2_500n] };
const whole: Sells = { min: 500n, max: 20_000n, step: 500n };
const cents: Sells = { min: 500n, max: 20_000n, step: 1n };
const said = (sells: Sells, price: bigint) => passesFor(sells, price).map(({ face, toPay, stays }) => [face, toPay, stays]);

it('one pass for the whole price where it is sold, and otherwise the next less and the next more, to the cent', () => {
  expect(said(cents, 2_347n)).toEqual([[2_347n, 0n, 0n]]);
  expect(said(few, 2_500n)).toEqual([[2_500n, 0n, 0n]]);
  expect(said(few, 2_347n)).toEqual([
    [1_000n, 1_347n, 0n],
    [2_500n, 0n, 153n],
  ]);
  expect(said(whole, 2_347n)).toEqual([
    [2_000n, 347n, 0n],
    [2_500n, 0n, 153n],
  ]);
});

it('below the smallest there is only more, above the largest only less, and nothing for nothing', () => {
  expect(said(few, 999n)).toEqual([[1_000n, 0n, 1n]]);
  expect(said(whole, 1n)).toEqual([[500n, 0n, 499n]]);
  expect(said(few, 12_000n)).toEqual([[10_000n, 2_000n, 0n]]);
  expect(said(whole, 20_001n)).toEqual([[20_000n, 1n, 0n]]);
  for (const sells of [few, whole, cents]) for (const none of [0n, -1n]) expect(passesFor(sells, none)).toEqual([]);
});

it('every pass it offers is sold, and price, rest and what stays always add up', () => {
  const odd: Sells = { min: 700n, max: 1_900n, step: 500n };
  for (const sells of [few, whole, cents, odd])
    for (let price = 1n; price < 21_000n; price += 37n)
      for (const { face, toPay, stays } of passesFor(sells, price)) {
        expect(isSold(sells, face)).toBe(true);
        expect(face + toPay - stays).toBe(price);
        expect(toPay === 0n || stays === 0n).toBe(true);
      }
});

it('the signed text is read back whole, and no other text is one', () => {
  const agreed = { shop: 'station-books', name: 'Station Books', price: 2_347n, face: 2_500n };
  const text = agreedPassText(agreed);
  expect(readAgreedPass(text)).toEqual(agreed);
  for (const other of [
    ` ${text}`,
    text.replace('2500', '02500'),
    text.replace('"}', '","more":"1"}'),
    '{}',
    'null',
    '',
    text.replace('2347', '0'),
  ])
    expect(readAgreedPass(other)).toBeNull();
});
